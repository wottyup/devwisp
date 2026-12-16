import { memberKey } from './client'
import type { DeliveryRef, Job, Member, Round } from './client'

export type WorkflowTone = 'idle' | 'live' | 'delivered' | 'rework' | 'blocked'
export interface WorkflowGraphNode { stage: Job['stage']; job?: Job }
export interface WorkflowLink {
  from: string
  to: string
  kind: 'assignment' | 'delivery' | 'rework' | 'waiting' | 'reuse'
  tone: WorkflowTone
  pulse: boolean
}

const reviewStages = ['branchReview', 'teamReview', 'requirementReview', 'review']
const available = (job: Job) => !job.invalidated && !['superseded', 'stopped'].includes(job.status)
const sameRef = (left: DeliveryRef, right: DeliveryRef) => left.jobId === right.jobId
  && left.member === right.member && left.attempt === right.attempt && left.version === right.version
const refMatches = (ref: DeliveryRef, job: Job) => ref.jobId === job.id && ref.member === job.member
  && ref.attempt === job.attempt && ref.version === job.deliveryVersion
const started = (job: Job) => ['sending', 'running', 'done', 'unknown'].includes(job.status)
  || Boolean(job.turnId || job.startedAt || job.reusedFrom?.length)

export const leaderOnly = (round: Round) => (round.workflowVersion ?? 1) >= 4

function visibleReview(round: Round, job: Job) {
  if (!available(job) || !reviewStages.includes(job.stage)) return false
  return !leaderOnly(round) || (job.stage === 'review' && job.member === round.leader
    && !job.selfCheck && !job.reusedFrom?.length && workflowReviewInfo(round, job).independent === true)
}

export function taskReview(round: Round, task: Job, finalReview?: Job) {
  if (leaderOnly(round)) {
    if (!finalReview || finalReview.verdict === 'rework' || task.reviewId !== finalReview.id) return
    return finalReview.deliveryRefs?.some(ref => refMatches(ref, task)) ? finalReview : undefined
  }
  return round.jobs.filter(job => {
    if (job.status === 'stopped' || (job.status === 'superseded' && !job.invalidated)) return false
    if (job.stage === 'teamReview') return task.teamId && job.teamId === task.teamId
    if (job.stage !== 'branchReview') return false
    if (job.deliveryRefs?.length) return job.deliveryRefs.some(ref => refMatches(ref, task))
    return job.parentReviewId ? job.parentReviewId === task.id : job.member === task.member
  }).at(-1)
}

export function workflowReviewJobs(round: Round): Job[] {
  const reviews = round.jobs.filter(job => visibleReview(round, job))
  const latestBranch = new Map(reviews.filter(job => job.stage === 'branchReview' && job.deliveryRefs?.length === 1)
    .map(job => [job.deliveryRefs![0].member, job.id]))
  return reviews.filter(job => job.stage !== 'branchReview' || job.deliveryRefs?.length !== 1
    || latestBranch.get(job.deliveryRefs[0].member) === job.id)
}

export function workflowReviewInfo(round: Round, job: Job): { members: Member[]; independent: boolean | null } {
  const refs = job.deliveryRefs ?? []
  const work = round.jobs.filter(item => item.stage === 'work')
  const inputs = refs.length
    ? refs.map(ref => work.find(branch => branch.id === ref.jobId && branch.member === ref.member))
    : job.stage === 'branchReview' && job.parentReviewId ? [work.find(branch => branch.id === job.parentReviewId)]
      : job.stage === 'teamReview' && job.teamId ? work.filter(branch => branch.teamId === job.teamId)
      : job.stage === 'review' && (round.workflowVersion ?? 1) < 3 ? work : []
  const members = [...new Map(inputs.filter((item): item is Job => Boolean(item))
    .map(item => round.members[item.member - 1]).filter(Boolean).map(member => [memberKey(member), member])).values()]
  const reviewer = round.members[job.member - 1]
  return {
    members,
    independent: job.selfCheck ? false : !reviewer || !inputs.length || inputs.some(item => !item) ? null
      : members.every(member => memberKey(member) !== memberKey(reviewer)),
  }
}

/** Edges describe bound deliveries and explicit returns, never row proximity. */
export function workflowLinks(round: Round, nodes: WorkflowGraphNode[]): WorkflowLink[] {
  const jobs = nodes.flatMap(node => node.job ? [node.job] : [])
  const work = jobs.filter(job => job.stage === 'work')
  const reviews = jobs.filter(job => visibleReview(round, job))
  const byId = new Map(round.jobs.map(job => [job.id, job]))
  const edges: WorkflowLink[] = []
  const running = round.status === 'active' && !round.paused
  const currentRefs = (review: Job) => Boolean(review.deliveryRefs?.length) && review.deliveryRefs!.every(ref =>
    work.some(branch => branch.status === 'done' && refMatches(ref, branch)))
  const accepted = (review: Job) => review.status === 'done' && review.verdict === 'accept'
    && workflowReviewInfo(round, review).independent === true && currentRefs(review)
  const transferTone = (target: Job): WorkflowTone => {
    if (target.status === 'pending' || !started(target)) return 'idle'
    if (['blocked', 'unknown'].includes(target.status) || target.phase === 'approval') return 'blocked'
    return target.status === 'done' ? 'delivered' : 'live'
  }
  const add = (from: Job, to: Job, kind: WorkflowLink['kind'], tone: WorkflowTone) => {
    edges.push({ from: from.id, to: to.id, kind, tone,
      pulse: running && (tone === 'live' || kind === 'rework' && ['running', 'sending'].includes(to.status)) })
  }

  const plan = jobs.find(job => job.stage === 'plan')
  if (plan) for (const branch of work) {
    // A retry does not send the original planning assignment a second time.
    const first = round.jobs.find(job => job.stage === 'work' && job.member === branch.member) ?? branch
    add(plan, branch, 'assignment', plan.status === 'done' && started(first) ? 'delivered' : 'idle')
  }

  for (const target of reviews) {
    const independent = workflowReviewInfo(round, target).independent === true
    if (leaderOnly(round)) {
      const complete = target.deliveryRefs?.length === work.length && work.every(branch =>
        branch.status === 'done' && branch.deliveryVersion && target.deliveryRefs?.some(ref => refMatches(ref, branch)))
      for (const branch of work) {
        if (target.deliveryRefs?.some(ref => refMatches(ref, branch))) {
          add(branch, target, 'delivery', complete || target.verdict === 'rework' ? transferTone(target) : 'idle')
        }
      }
    } else if (target.stage === 'branchReview' || target.stage === 'teamReview') {
      for (const branch of work) {
        const bound = target.deliveryRefs?.length
          ? target.deliveryRefs.some(ref => refMatches(ref, branch))
          : target.stage === 'branchReview' ? target.parentReviewId === branch.id
            : (round.workflowVersion ?? 1) < 3 && Boolean(branch.teamId && target.teamId === branch.teamId)
        if (bound) add(branch, target, 'delivery', independent && branch.status === 'done' ? transferTone(target) : 'idle')
      }
    } else {
      const previousStage = target.stage === 'requirementReview' ? 'branchReview'
        : reviews.some(job => job.stage === 'requirementReview') ? 'requirementReview' : 'teamReview'
      for (const source of reviews.filter(job => job.stage === previousStage)) {
        if (source.parentReviewId === target.id || target.parentReviewId === source.id && source.verdict === 'rework') continue
        const bound = source.deliveryRefs?.length && source.deliveryRefs.every(ref => target.deliveryRefs?.some(input => sameRef(ref, input)))
        const legacy = (round.workflowVersion ?? 1) < 3 && source.stage === 'teamReview' && !target.deliveryRefs?.length
        if (!bound && !legacy) continue
        const ready = independent && (accepted(source) || legacy && source.status === 'done' && source.verdict === 'accept'
          && workflowReviewInfo(round, source).independent === true)
        const reuse = target.reusedFrom?.includes(source.id)
        add(source, target, reuse ? 'reuse' : 'delivery', ready ? transferTone(target) : 'idle')
      }
      if (target.stage === 'review' && (round.workflowVersion ?? 1) < 3 && !reviews.some(job => job.stage === 'teamReview')) {
        for (const branch of work) {
          if (!target.deliveryRefs?.length || target.deliveryRefs.some(ref => refMatches(ref, branch))) {
            add(branch, target, 'delivery', independent && branch.status === 'done' ? transferTone(target) : 'idle')
          }
        }
      }
    }
  }

  for (const target of jobs) {
    if (!available(target)) continue
    const source = reviews.find(review => review.id === target.parentReviewId && review.verdict === 'rework' && review.status === 'done')
    if (!source || workflowReviewInfo(round, source).independent === false) continue
    if (target.stage === 'work' && reviews.some(review => (review.stage === 'branchReview' || leaderOnly(round))
      && review.deliveryRefs?.some(ref => refMatches(ref, target)))) continue
    const bound = target.stage === 'work' ? source.deliveryRefs?.some(ref => {
      const original = byId.get(ref.jobId)
      return original?.stage === 'work' && refMatches(ref, original) && original.member === target.member
        && target.attempt > ref.attempt
    }) ?? ((round.workflowVersion ?? 1) < 3 && Boolean(target.teamId && target.teamId === source.teamId))
      : source.stage === 'review' && target.stage === 'requirementReview'
        && Boolean(source.deliveryRefs?.length && source.deliveryRefs.every(ref => target.deliveryRefs?.some(input => sameRef(ref, input))))
    if (bound) add(source, target, 'rework', 'rework')
  }

  if (nodes.some(node => node.stage === 'review' && !node.job)) {
    if (leaderOnly(round)) {
      for (const branch of work) {
        edges.push({ from: branch.id, to: 'review:pending', kind: 'waiting', tone: 'idle', pulse: false })
      }
      return edges
    }
    const prerequisites = reviews.filter(job => job.stage !== 'review')
    const lastStage = prerequisites.some(job => job.stage === 'requirementReview') ? 'requirementReview'
      : prerequisites.some(job => job.stage === 'teamReview') ? 'teamReview' : 'branchReview'
    for (const source of prerequisites.filter(job => job.stage === lastStage && job.verdict !== 'rework'
      && workflowReviewInfo(round, job).independent !== false && currentRefs(job))) {
      edges.push({ from: source.id, to: 'review:pending', kind: 'waiting', tone: 'idle', pulse: false })
    }
  }
  return edges
}
