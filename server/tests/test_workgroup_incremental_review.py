"""Version-bound branch review, requirement review and final acceptance gates."""
from __future__ import annotations

import asyncio
import copy
import json
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import test_workgroups as fixture
from api_fixture import request
from devwisp.features.workgroups import workflow
from devwisp.features.workgroups.workspace_manager import WorkspaceManager
from devwisp.features.workgroups.store import public_run

DONE = {"decision": "done", "summary": "交付完成", "evidence": "实际文件与检查通过"}
ACCEPT = {"decision": "accept", "summary": "审核通过", "evidence": "已核查绑定快照内实际文件"}


def make_run(*, leader=1, requirement_leader=2, task_leader=3, workers=(4, 5)):
    run = {"id": str(uuid4()), "groupId": "group", "revision": 1, "mode": "develop", "workflowVersion": 3,
           "status": "active", "text": "独立交付并分层审核", "context": [], "target": 0, "leader": leader,
           "jobs": [], "members": [{"name": f"成员{i}", "threadId": str(i), "cwd": "/project", "engine": "codex"}
                       for i in range(1, 6)], "reworks": 0}
    workflow.normalize(run)
    run["jobs"] = workflow.initial_jobs(run)
    plan = {"summary": "确定负责人和执行分支", "requirementLeader": requirement_leader, "teams": [
        {"title": "任务团队", "leader": task_leader,
         "tasks": [{"member": member, "task": f"实现分支{member}", "scope": [f"file-{member}.txt"]} for member in workers]},
    ]}
    workflow.finish(run, run["jobs"][0], json.dumps(plan))
    return run


def deliver(run, member):
    item = workflow.latest_work(run)[member]
    item.update(status="done", brief="完成", evidence="已验证", changedFiles=[f"file-{member}.txt"])
    workflow.seal_delivery(run, item, {"actual": f"delivery-{item['attempt']}"})
    workflow.advance(run)
    return item


def accept(run, item):
    workflow.finish(run, item, json.dumps(ACCEPT))
    workflow.advance(run)


class ReviewStateTests(unittest.TestCase):
    def test_old_review_must_finish_before_the_group_leader_can_accept(self):
        run = make_run(leader=5, workers=(4,))
        branch = deliver(run, 4)
        old = workflow.branch_review(run, branch)
        old["status"] = "running"
        workflow.restore_leader_review(run)
        self.assertTrue(old["invalidated"])
        self.assertFalse(any(item["stage"] == "review" for item in run["jobs"]))
        accept(run, old)
        self.assertEqual(old["status"], "superseded")
        final = run["jobs"][-1]
        self.assertEqual((final["stage"], final["member"]), ("review", 5))
        self.assertEqual(final["deliveryRefs"], [workflow.delivery_ref(branch)])
        self.assertTrue(workflow.review_ready(run, final))

    def test_migrating_an_old_final_return_resumes_with_the_group_leader(self):
        run = make_run(workers=(4,))
        branch = deliver(run, 4)
        accept(run, workflow.branch_review(run, branch))
        accept(run, run["jobs"][-1])
        previous = run["jobs"][-1]
        workflow.finish(run, previous, json.dumps({"decision": "rework", "summary": "核对集成结果"}))
        workflow.restore_leader_review(run)
        self.assertTrue(previous["invalidated"])
        self.assertEqual([(item["stage"], item["member"]) for item in run["jobs"]
                          if item["status"] == "pending"], [("review", 1)])

    def test_public_history_labels_self_check_without_rewriting_verdict(self):
        run = make_run(requirement_leader=3, task_leader=4, workers=(2, 4))
        branch = deliver(run, 4)
        deliver(run, 2)
        old = workflow.job("branchReview", 4)
        old.update(teamId=branch["teamId"], deliveryRefs=[workflow.delivery_ref(branch)], status="done", verdict="accept")
        run["jobs"].append(old)
        final = workflow.job("review", 1)
        final.update(deliveryRefs=workflow.delivery_refs(run), status="done", verdict="accept")
        run["jobs"].append(final)
        run["status"] = "complete"
        before = copy.deepcopy(run)
        view = public_run(run)
        self.assertEqual(run, before)
        projected = next(item for item in view["jobs"] if item["id"] == old["id"])
        self.assertTrue(projected["selfCheck"])
        self.assertEqual(projected["selfCheckVerdict"], "accept")
        self.assertNotIn("verdict", projected)
        projected_final = next(item for item in view["jobs"] if item["id"] == final["id"])
        self.assertEqual(projected_final["verdict"], "accept")
        self.assertNotIn("selfCheck", projected_final)
        self.assertEqual(view["reviewProgress"]["approved"], 0)
        self.assertEqual(view["reviewProgress"]["final"]["status"], "accepted")

    def test_developer_leader_is_escalated_for_own_branch(self):
        run = make_run(requirement_leader=3, task_leader=4, workers=(2, 4))
        first = deliver(run, 2)
        self.assertEqual(workflow.branch_review(run, first)["member"], 4)
        own = deliver(run, 4)
        self.assertEqual(workflow.branch_review(run, own)["member"], 3)
        forged = workflow.job("branchReview", 4)
        forged["deliveryRefs"] = [workflow.delivery_ref(own)]
        forged["teamId"] = own["teamId"]
        self.assertFalse(workflow.review_ready(run, forged))
        forged.update(status="running")
        with self.assertRaises(ValueError):
            workflow.finish(run, forged, json.dumps(ACCEPT))
        self.assertNotIn("verdict", forged)

    def test_reviewer_alias_to_same_native_session_is_not_independent(self):
        run = make_run(requirement_leader=3, task_leader=3, workers=(4,))
        run["members"][2]["threadId"] = run["members"][3]["threadId"]
        branch = deliver(run, 4)
        self.assertEqual(workflow.branch_review(run, branch)["member"], 1)

    def test_legacy_team_review_is_reassigned_on_recovery(self):
        run = make_run(requirement_leader=3, task_leader=4, workers=(2, 4))
        run["workflowVersion"] = 2
        for branch in workflow.latest_work(run).values():
            branch["status"] = "done"
        team = run["teams"][0]
        old = workflow.job("teamReview", 4)
        old["teamId"] = team["id"]
        run["jobs"].append(old)
        final = workflow.job("review", 1)
        final.update(status="done", verdict="accept")
        run["jobs"].append(final)
        recovered = json.loads(json.dumps(run))
        workflow.advance(recovered)
        old = next(item for item in recovered["jobs"] if item["id"] == old["id"])
        self.assertEqual(old["status"], "superseded")
        self.assertEqual(next(item for item in recovered["jobs"] if item["id"] == final["id"])["status"], "superseded")
        replacement = recovered["jobs"][-1]
        self.assertEqual((replacement["stage"], replacement["member"]), ("teamReview", 1))
        workflow.finish(recovered, old, json.dumps(ACCEPT))
        self.assertNotIn("verdict", old)
        workflow.finish(recovered, replacement, json.dumps(ACCEPT))
        self.assertEqual(replacement["verdict"], "accept")

    def test_branch_review_rejects_other_team_scope(self):
        run = make_run()
        branch = deliver(run, 4)
        review = workflow.branch_review(run, branch)
        review["teamId"] = "different-team"
        self.assertFalse(workflow.review_ready(run, review))
        with self.assertRaises(ValueError):
            workflow.finish(run, review, json.dumps(ACCEPT))

    def test_team_leader_cannot_review_another_teams_branch(self):
        run = make_run(workers=(4, 5))
        team = dict(run["teams"][0], id=str(uuid4()), leader=2, members=[2, 5])
        run["teams"].append(team)
        workflow.latest_work(run)[5]["teamId"] = team["id"]
        branch = deliver(run, 5)
        review = workflow.branch_review(run, branch)
        self.assertEqual(review["member"], 2)
        forged = dict(review, member=3)
        self.assertFalse(workflow.review_ready(run, forged))
        with self.assertRaises(ValueError):
            workflow.finish(run, forged, json.dumps(ACCEPT))

    def test_legacy_unversioned_team_review_cannot_satisfy_incremental_gate(self):
        run = make_run(requirement_leader=3, task_leader=4, workers=(2, 4))
        branch = deliver(run, 4)
        old = workflow.job("teamReview", 4)
        old.update(teamId=branch["teamId"], status="running")
        run["jobs"].append(old)
        workflow.advance(run)
        self.assertTrue(old["invalidated"])
        workflow.finish(run, old, json.dumps(ACCEPT))
        self.assertEqual(old["status"], "superseded")
        self.assertNotIn("verdict", old)

    def test_recovered_self_review_invalidates_derived_acceptance(self):
        run = make_run(requirement_leader=3, task_leader=4, workers=(4,))
        branch = deliver(run, 4)
        correct = workflow.branch_review(run, branch)
        correct["status"] = "superseded"
        old = workflow.job("branchReview", 4)
        old.update(teamId=branch["teamId"], deliveryRefs=[workflow.delivery_ref(branch)], status="done", verdict="accept")
        run["jobs"].append(old)
        requirement = workflow.job("requirementReview", 3)
        requirement.update(deliveryRefs=[workflow.delivery_ref(branch)], status="done", verdict="accept")
        run["jobs"].append(requirement)
        run["mergeCheck"] = {"status": "passed"}
        workflow.advance(run)
        self.assertTrue(old["invalidated"])
        self.assertTrue(requirement["invalidated"])
        self.assertEqual(run["mergeCheck"]["status"], "pending")
        replacement = workflow.branch_review(run, branch)
        self.assertEqual(replacement["member"], 3)
        accept(run, replacement)
        self.assertNotEqual(run["jobs"][-1]["id"], requirement["id"])

    def test_wrong_review_report_keeps_version_and_requires_real_verdict(self):
        run = make_run(workers=(4,))
        branch = deliver(run, 4)
        review = workflow.branch_review(run, branch)
        workflow.finish(run, review, json.dumps(DONE))
        workflow.advance(run)
        correction = workflow.branch_review(run, branch)
        self.assertEqual(correction["correctionFor"], review["id"])
        self.assertEqual(correction["deliveryRefs"], review["deliveryRefs"])
        self.assertFalse(workflow.approved_branches(run))
        workflow.finish(run, review, json.dumps(ACCEPT))
        self.assertEqual(review["status"], "superseded")
        accept(run, correction)
        requirement = run["jobs"][-1]
        accept(run, requirement)
        final = run["jobs"][-1]
        workflow.finish(run, final, json.dumps(DONE))
        workflow.advance(run)
        self.assertEqual(run["jobs"][-1]["correctionFor"], final["id"])
        self.assertEqual(run["requirement"]["totalReviewId"], run["jobs"][-1]["id"])
        self.assertFalse(workflow.final_ready(run, run["jobs"][-1]))
        self.assertEqual(run["reworks"], 0)

    def test_a_rework_is_immediate_while_b_runs_and_stale_receipt_cannot_approve_new_attempt(self):
        run = make_run()
        workflow.latest_work(run)[5]["status"] = "running"
        first = deliver(run, 4)
        review = workflow.branch_review(run, first)
        self.assertEqual(review["stage"], "branchReview")
        self.assertEqual(review["member"], 3)
        self.assertEqual(review["deliveryRefs"], [workflow.delivery_ref(first)])
        workflow.finish(run, review, json.dumps({"decision": "rework", "summary": "A需补充边界", "changes": [
            {"member": 4, "reason": "仅返工A"},
        ]}))
        workflow.advance(run)
        second = workflow.latest_work(run)[4]
        self.assertEqual(second["attempt"], 2)
        self.assertNotEqual(second["id"], first["id"])
        self.assertEqual(workflow.latest_work(run)[5]["status"], "running")
        second = deliver(run, 4)
        current_review = workflow.branch_review(run, second)
        workflow.finish(run, review, json.dumps(ACCEPT))
        self.assertEqual(review["status"], "superseded")
        self.assertTrue(review["invalidated"])
        self.assertNotEqual(current_review["deliveryRefs"], review["deliveryRefs"])
        self.assertFalse(any(item["stage"] in ("requirementReview", "review") for item in run["jobs"]))
        accept(run, current_review)
        self.assertEqual(run["reviewProgress"]["approved"], 1)
        deliver(run, 5)
        accept(run, workflow.branch_review(run, workflow.latest_work(run)[5]))
        requirement = next(item for item in reversed(run["jobs"]) if item["stage"] == "requirementReview")
        self.assertEqual(requirement["member"], 2)
        self.assertFalse(any(item["stage"] == "review" for item in run["jobs"]))
        accept(run, requirement)
        final = run["jobs"][-1]
        self.assertEqual((final["stage"], final["member"]), ("review", 1))
        accept(run, final)
        self.assertNotEqual(run["status"], "complete", "native acceptance cannot bypass actual merge")
        run["mergeCheck"] = {"status": "merged"}
        workflow.advance(run)
        self.assertEqual(run["status"], "complete")

    def test_only_distinct_rejections_consume_a_branch_rework_limit(self):
        run = make_run(workers=(4,))
        for _ in range(2):
            worker = workflow.latest_work(run)[4]
            workflow.finish(run, worker, json.dumps({"decision": "blocked", "summary": "等待依赖"}))
            workflow.advance(run)
            workflow.retry(run)

        for count in (1, 2, 3):
            branch = deliver(run, 4)
            reviewer = workflow.branch_review(run, branch)
            workflow.finish(run, reviewer, json.dumps({
                "decision": "rework", "summary": "复核文件", "reason": "补充验收",
            }))
            workflow.advance(run)
            worker = workflow.latest_work(run)[4]
            self.assertEqual(worker["reworkCount"], count)
            self.assertEqual(worker["status"], "pending" if count <= 2 else "blocked")
            if count == 1:
                self.assertEqual(worker["attempt"], 4)
                workflow.correct_report(run, worker, workflow.INVALID_REPORT, malformed=True)
                corrected = workflow.latest_work(run)[4]
                self.assertEqual(corrected["reworkCount"], 1)
                self.assertEqual(corrected["attempt"], 5)
                # Older stored attempts lack the derived count.
                for job in run["jobs"]:
                    job.pop("reworkCount", None)
                restored = public_run(run)
                self.assertEqual(workflow.latest_work(restored)[4]["reworkCount"], 1)

    def test_requirement_rework_invalidates_only_affected_branch_and_all_dependent_conclusions(self):
        run = make_run()
        for member in (4, 5):
            branch = deliver(run, member)
            accept(run, workflow.branch_review(run, branch))
        requirement = run["jobs"][-1]
        b_review = workflow.branch_review(run, workflow.latest_work(run)[5])
        workflow.finish(run, requirement, json.dumps({"decision": "rework", "summary": "退回A", "changes": [
            {"member": 4, "reason": "A的需求验收未通过"},
        ]}))
        workflow.advance(run)
        self.assertTrue(workflow._accepted(run, b_review))
        self.assertEqual(workflow.latest_work(run)[5]["attempt"], 1)
        deliver(run, 4)
        workflow.finish(run, requirement, json.dumps(ACCEPT))
        self.assertTrue(requirement["invalidated"])
        self.assertNotIn("verdict", requirement)
        self.assertEqual(run["reviewProgress"]["approved"], 1)
        self.assertFalse(any(item["stage"] == "review" and not item.get("invalidated") for item in run["jobs"]))

    def test_final_rejection_returns_to_requirement_owner_before_any_worker_rework(self):
        run = make_run()
        for member in (4, 5):
            branch = deliver(run, member)
            accept(run, workflow.branch_review(run, branch))
        accept(run, run["jobs"][-1])
        final = run["jobs"][-1]
        before = {member: branch["id"] for member, branch in workflow.latest_work(run).items()}
        workflow.finish(run, final, json.dumps({"decision": "rework", "summary": "请需求负责人复核", "reason": "检查需求整体验收"}))
        workflow.advance(run)
        requirement = run["jobs"][-1]
        self.assertEqual(requirement["stage"], "requirementReview")
        self.assertEqual(requirement["parentReviewId"], final["id"])
        self.assertEqual(before, {member: branch["id"] for member, branch in workflow.latest_work(run).items()})
        accept(run, requirement)
        self.assertEqual(run["jobs"][-1]["stage"], "review")
        self.assertNotEqual(run["jobs"][-1]["id"], final["id"])

    def test_role_reuse_keeps_real_branch_review_and_merge_gate(self):
        run = make_run(requirement_leader=1, task_leader=1, workers=(4,))
        branch = deliver(run, 4)
        review = workflow.branch_review(run, branch)
        self.assertEqual(review["status"], "pending")
        accept(run, review)
        requirement, final = run["jobs"][-2:]
        self.assertEqual(requirement["stage"], "requirementReview")
        self.assertEqual(requirement["reusedFrom"], [review["id"]])
        self.assertEqual(final["reusedFrom"], [requirement["id"]])
        self.assertEqual(run["status"], "active")
        run["mergeCheck"] = {"status": "merged"}
        workflow.advance(run)
        self.assertEqual(run["status"], "complete")

    def test_same_reviewer_still_checks_combined_requirement_after_isolated_branch_approvals(self):
        run = make_run(requirement_leader=2, task_leader=2)
        for member in (4, 5):
            branch = deliver(run, member)
            accept(run, workflow.branch_review(run, branch))
        requirement = run["jobs"][-1]
        self.assertEqual(requirement["stage"], "requirementReview")
        self.assertEqual(requirement["status"], "pending")
        self.assertNotIn("reusedFrom", requirement)
        self.assertEqual(len(requirement["deliveryRefs"]), 2)
        self.assertFalse(any(item["stage"] == "review" for item in run["jobs"]))
        accept(run, requirement)
        self.assertEqual(run["jobs"][-1]["stage"], "review")

    def test_version_change_invalidates_pending_final_and_rejects_late_acceptance(self):
        run = make_run()
        for member in (4, 5):
            branch = deliver(run, member)
            accept(run, workflow.branch_review(run, branch))
        accept(run, run["jobs"][-1])
        final = run["jobs"][-1]
        final["status"] = "running"
        branch = workflow.latest_work(run)[4]
        workflow.seal_delivery(run, branch, {"actual": "updated capture"})
        workflow.finish(run, final, json.dumps(ACCEPT))
        self.assertTrue(final["invalidated"])
        self.assertEqual(final["status"], "superseded")
        self.assertNotIn("verdict", final)
        self.assertFalse(workflow.final_ready(run, final))

    def test_scope_mismatch_cannot_rework_another_branch(self):
        run = make_run()
        branch = deliver(run, 4)
        review = workflow.branch_review(run, branch)
        count = len(run["jobs"])
        with self.assertRaisesRegex(ValueError, "本次审核"):
            workflow.finish(run, review, json.dumps({"decision": "rework", "summary": "错误打回", "changes": [
                {"member": 5, "reason": "不属于本次审核"},
            ]}))
        self.assertEqual(len(run["jobs"]), count)
        self.assertEqual(workflow.latest_work(run)[5]["attempt"], 1)

    def test_review_waits_for_snapshot_freeze_completion(self):
        run = make_run()
        branch = deliver(run, 4)
        review = workflow.branch_review(run, branch)
        review.update(status="superseded", invalidated=True)
        branch["checkingDelivery"] = True
        workflow.advance(run)
        self.assertEqual(run["status"], "active")
        self.assertIsNone(workflow.branch_review(run, branch))
        branch.pop("checkingDelivery")
        workflow.advance(run)
        self.assertIsNotNone(workflow.branch_review(run, branch))

    def test_review_failure_does_not_block_other_branch_review_and_retry_keeps_binding(self):
        run = make_run()
        a = deliver(run, 4)
        a_review = workflow.branch_review(run, a)
        workflow.finish(run, a_review, json.dumps({"decision": "blocked", "summary": "审核工具失败", "evidence": "实际失败"}))
        b = deliver(run, 5)
        accept(run, workflow.branch_review(run, b))
        self.assertEqual(run["status"], "blocked")
        workflow.retry(run)
        retried = run["jobs"][-1]
        self.assertEqual(retried["deliveryRefs"], a_review["deliveryRefs"])
        self.assertEqual(retried["reviewRole"], "taskLeader")
        self.assertEqual(retried["attempt"], a_review["attempt"] + 1)
        self.assertTrue(workflow._accepted(run, workflow.branch_review(run, b)))


class IncrementalReviewTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = fixture.WorkgroupTests.asyncSetUp
    emit = fixture.WorkgroupTests.emit
    interrupt = fixture.WorkgroupTests.interrupt
    finish = fixture.WorkgroupTests.finish
    wait_for = fixture.WorkgroupTests.wait_for
    read = fixture.WorkgroupTests.read

    async def start_turn(self, tid, prompt, *args, **kwargs):
        self.assertNotIn(tid, self.active, "native conversation must have at most one active turn")
        return await fixture.WorkgroupTests.start_turn(self, tid, prompt, *args, **kwargs)

    async def send(self, **overrides):
        body = {"id": str(uuid4()), "mode": "develop", "text": "逐支审核测试", "revision": 1, **overrides}
        # Exercise saved v3 rounds, including their transition on restart/retry.
        add = self.service.store.add
        with patch.object(self.service.store, "add", side_effect=lambda run: add({**run, "workflowVersion": 3})):
            code, run = await request(self.app, "POST", self.base + "/messages", body)
        self.assertEqual(code, 200, run)
        self.assertEqual(run["workflowVersion"], 3)
        return body

    async def plan(self, body, *, workers=(4, 5), requirement_leader=2, task_leader=3, prefix=""):
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "指定分层负责人", "requirementLeader": requirement_leader, "teams": [
            {"title": "逐支审核团队", "leader": task_leader, "tasks": [
                {"member": member, "task": f"实现{prefix}分支{member}", "scope": [f"{prefix}file-{member}.txt"]}
                for member in workers]},
        ]})
        await self.wait_for(lambda: all(self.ids[member - 1] in self.active for member in workers))

    async def deliver(self, body, member, text="delivered\n", *, git=False):
        item = workflow.latest_work(self.read(body))[member]
        root = Path(item.get("workspace", {}).get("cwd", self.group["members"][member - 1]["cwd"]))
        path = item["scope"][0]
        (root / path).write_text(text)
        tid = self.ids[member - 1]
        if not git:
            self.threads[tid].setdefault("devwispWorkspaceChanges", {})[self.active[tid]] = [
                {"path": path, "kind": "update", "diff": "+" + text},
            ]
        await self.finish(tid, DONE)
        await self.wait_for(lambda: workflow.latest_work(self.read(body))[member].get("deliveryVersion") is not None
                            and not workflow.latest_work(self.read(body))[member].get("checkingDelivery"))

    async def finish_audit(self, body, member, stage, report=ACCEPT):
        tid = self.ids[member - 1]
        await self.wait_for(lambda: tid in self.active)
        run = self.read(body)
        active = [job for job in run["jobs"] if job["member"] == member and job["status"] == "running"]
        self.assertTrue(any(job["stage"] == stage for job in active), active)
        await self.finish(tid, report)

    async def finish_requirement(self, body, *, task_leader=3, requirement_leader=2, workers=(4, 5)):
        for member in workers:
            if self.ids[member - 1] in self.active:
                await self.deliver(body, member)
            await self.finish_audit(body, task_leader, "branchReview")
            await self.wait_for(lambda: self.ids[task_leader - 1] not in self.active)
        await self.finish_audit(body, requirement_leader, "requirementReview")
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_new_round_uses_one_leader_review_and_direct_targeted_rework(self):
        body = {"id": str(uuid4()), "mode": "develop", "text": "群负责人验收", "revision": 1}
        code, created = await request(self.app, "POST", self.base + "/messages", body)
        self.assertEqual(code, 200, created)
        self.assertEqual(created["workflowVersion"], 4)
        await self.plan(body, requirement_leader=2, task_leader=3)
        self.assertEqual(self.read(body)["teams"][0]["leader"], 1)
        self.assertNotIn("requirementLeader", self.sent[0][1])
        await self.deliver(body, 4)
        self.assertEqual(set(self.active), {self.ids[4]})
        await self.deliver(body, 5)
        await self.wait_for(lambda: self.ids[0] in self.active)
        run = self.read(body)
        review = run["jobs"][-1]
        self.assertEqual(review["deliveryRefs"], workflow.delivery_refs(run))
        self.assertEqual(len(review["reviewSnapshot"]["deliveries"]), 2)
        self.assertFalse(workflow.review_ready(run, {**review, "member": 2}))
        self.assertFalse(workflow.review_ready(run, {**review, "deliveryRefs": review["deliveryRefs"][:1]}))
        self.assertFalse(workflow.review_ready(run, {**review, "stage": "branchReview"}))
        self.assertEqual(run["reviewProgress"]["inReview"], 2)
        self.assertIn("统一审核", self.sent[-1][1])
        await self.finish_audit(body, 1, "review", {"decision": "rework", "summary": "补齐 A", "changes": [
            {"member": 4, "reason": "修复 A 的边界"},
        ]})
        await self.wait_for(lambda: self.ids[3] in self.active)
        self.assertEqual(set(self.active), {self.ids[3]})
        self.assertEqual(workflow.latest_work(self.read(body))[4]["parentReviewId"], review["id"])
        await self.deliver(body, 4, "新版 A")
        await self.wait_for(lambda: self.ids[0] in self.active)
        self.assertFalse(workflow.review_ready(self.read(body), review))
        count = len(self.sent)
        await self.service.close()
        await self.service.start()
        await self.wait_for(lambda: (self.ids[0], self.active[self.ids[0]]) in self.service.watching)
        self.assertEqual(len(self.sent), count)
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        final = self.read(body)
        self.assertEqual(final["mergeCheck"]["status"], "merged")
        self.assertEqual(final["reviewProgress"]["approved"], 2)
        self.assertEqual([(j["stage"], j["member"]) for j in final["jobs"] if j["stage"] in workflow.REVIEW_STAGES],
                         [("review", 1), ("review", 1)])
        self.assertEqual(sum(tid == self.ids[4] for tid, _, _ in self.sent), 1)
        self.assertFalse(any(tid in self.ids[1:3] for tid, _, _ in self.sent))

    async def test_malformed_work_report_recovers_native_edits_for_leader_after_restart(self):
        body = await self.send()
        await self.plan(body)
        await self.deliver(body, 5)
        await self.finish_audit(body, 3, "branchReview")
        await self.wait_for(lambda: self.ids[2] not in self.active)
        branch = workflow.latest_work(self.read(body))[4]
        worker = self.ids[3]
        root = Path(branch["workspace"]["cwd"])
        (root / "file-4.txt").write_text("original delivery\n")
        original_turn = self.active[worker]
        self.threads[worker]["turns"][-1]["items"].append({
            "id": "real-edit", "type": "fileChange", "status": "completed",
            "changes": [{"path": "file-4.txt", "kind": "update"}],
        })
        malformed = json.dumps(DONE) + ',"next":"待负责人复验。Fa~"}'
        await self.finish(worker, malformed)
        await self.wait_for(lambda: worker in self.active)
        run = self.read(body)
        corrected = workflow.latest_work(run)[4]
        self.assertEqual(corrected["correctionFor"], branch["id"])
        self.assertTrue(corrected["reportCorrection"])
        self.assertEqual(corrected["scope"], branch["scope"])
        lease = self.service.store.db.execute(
            "SELECT state FROM workgroup_file_claims WHERE job_id=?", (branch["id"],)).fetchone()
        self.assertEqual(lease[0], "delivered")
        self.assertIn("补交同一任务", self.sent[-1][1])
        self.assertEqual(run["reviewProgress"]["approved"], 1)
        self.assertEqual(self.service.store.detail(branch["id"])["turns"][0]["id"], original_turn)
        count = len(self.sent)
        await self.service.close()
        await self.service.start()
        await self.wait_for(lambda: (worker, self.active[worker]) in self.service.watching)
        self.assertEqual(len(self.sent), count)
        await self.finish(worker, DONE)
        await self.wait_for(lambda: workflow.latest_work(self.read(body))[4].get("deliveryVersion"))
        delivered = workflow.latest_work(self.read(body))[4]
        self.assertEqual(delivered["changedFiles"], ["file-4.txt"])
        snapshot = Path(delivered["reviewSnapshot"]["cwd"])
        self.assertEqual((snapshot / "file-4.txt").read_text(), "original delivery\n")
        self.assertEqual(self.read(body)["workflowVersion"], 4)
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_late_capture_from_malformed_work_still_enforces_scope_on_corrected_delivery(self):
        body = await self.send()
        await self.plan(body, workers=(4,))
        branch = workflow.latest_work(self.read(body))[4]
        worker = self.ids[3]
        original_turn = self.active[worker]
        await self.finish(worker, '{"decision":"done",')
        await self.wait_for(lambda: worker in self.active)
        self.service.store.attach_changes(worker, original_turn, [
            {"path": "outside.txt", "kind": "update", "contentVerified": True},
        ])
        await self.service._captured_delivery(branch["id"], original_turn)
        corrected = workflow.latest_work(self.read(body))[4]
        self.assertEqual(corrected["status"], "blocked")
        self.assertIn("范围外文件", corrected["brief"])
        self.assertNotIn(self.ids[2], self.active)

    async def test_a_rework_and_resubmission_are_reviewed_while_b_runs_then_two_higher_gates(self):
        body = await self.send()
        await self.plan(body)
        b_turn = self.active[self.ids[4]]
        await self.deliver(body, 4, "first A\n")
        await self.wait_for(lambda: self.ids[2] in self.active)
        run = self.read(body)
        first = workflow.latest_work(run)[4]
        audit = workflow.branch_review(run, first)
        self.assertEqual([ref["member"] for ref in audit["deliveryRefs"]], [4])
        self.assertEqual(len(audit["reviewSnapshot"]["deliveries"]), 1)
        snapshot_cwd = Path(audit["reviewSnapshot"]["deliveries"][0]["cwd"])
        self.assertEqual((snapshot_cwd / "file-4.txt").read_text(), "first A\n")
        self.assertFalse((snapshot_cwd / "file-5.txt").exists())
        self.assertEqual(self.active[self.ids[4]], b_turn)
        _, overview = await request(self.app, "GET", self.base + "/overview")
        self.assertEqual(overview["totalReview"]["pending"], 0)
        self.assertEqual(overview["totalReview"]["waiting"], 1)
        await self.finish_audit(body, 3, "branchReview", {"decision": "rework", "summary": "仅返工A", "changes": [
            {"member": 4, "reason": "补齐A的边界"},
        ]})
        await self.wait_for(lambda: self.ids[3] in self.active)
        self.assertEqual(self.active[self.ids[4]], b_turn)
        self.assertEqual(workflow.latest_work(self.read(body))[4]["attempt"], 2)
        await self.deliver(body, 4, "second A\n")
        await self.finish_audit(body, 3, "branchReview")
        await self.wait_for(lambda: self.read(body)["reviewProgress"]["approved"] == 1)
        self.assertEqual(sum(tid == self.ids[0] for tid, _, _ in self.sent), 1)
        await self.deliver(body, 5, "B\n")
        await self.finish_audit(body, 3, "branchReview")
        await self.finish_audit(body, 2, "requirementReview")
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        final = self.read(body)
        self.assertEqual(final["reviewProgress"]["approved"], 2)
        self.assertEqual(final["mergeCheck"]["status"], "merged")
        self.assertEqual(final["jobs"][-1]["deliveryRefs"], workflow.delivery_refs(final))

    async def test_failed_review_can_retry_before_b_finishes_and_approval_state_is_isolated(self):
        body = await self.send()
        await self.plan(body)
        b_turn = self.active[self.ids[4]]
        await self.deliver(body, 4)
        await self.wait_for(lambda: self.ids[2] in self.active and bool(self.service.watching))
        await self.codex._emit({"type": "server_request", "request_id": "branch-review-approval",
                               "params": {"threadId": self.ids[2], "turnId": self.active[self.ids[2]]}})
        await self.wait_for(lambda: any(job.get("phase") == "approval" for job in self.read(body)["jobs"] if job["stage"] == "branchReview"))
        await self.finish(self.ids[2], "", status="failed")
        await self.wait_for(lambda: any(job["stage"] == "branchReview" and job["status"] == "blocked" for job in self.read(body)["jobs"]))
        self.assertEqual(self.read(body)["status"], "active")
        await self.service.control(self.group["id"], body["id"], "retry", self.read(body)["revision"])
        self.assertNotIn(self.ids[2], self.active)
        self.assertEqual(self.active[self.ids[4]], b_turn)
        self.assertEqual(sum(tid == self.ids[3] for tid, _, _ in self.sent), 1)
        await self.deliver(body, 5)
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_restart_preserves_running_review_bindings_and_does_not_resend(self):
        body = await self.send()
        await self.plan(body)
        await self.deliver(body, 4)
        await self.wait_for(lambda: self.ids[2] in self.active)
        refs = workflow.branch_review(self.read(body), workflow.latest_work(self.read(body))[4])["deliveryRefs"]
        count = len(self.sent)
        await self.service.close()
        await self.service.start()
        await self.wait_for(lambda: len(self.service.watching) == 2)
        self.assertEqual(len(self.sent), count)
        retired = next(j for j in self.read(body)["jobs"] if j["stage"] == "branchReview")
        self.assertEqual(retired["deliveryRefs"], refs)
        self.assertTrue(retired["invalidated"])
        await self.finish_audit(body, 3, "branchReview")
        await self.deliver(body, 5)
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_final_gate_rejects_missing_branch_or_requirement_approval(self):
        for branches_accepted in (False, True):
            with self.subTest(branches_accepted=branches_accepted):
                run = make_run()
                for member in (4, 5):
                    branch = deliver(run, member)
                    if branches_accepted:
                        accept(run, workflow.branch_review(run, branch))
                final = workflow.job("review", 1)
                final.update(status="done", verdict="accept", deliveryRefs=workflow.delivery_refs(run), reviewRole="coordinator")
                run["jobs"].append(final)
                with patch.object(self.service.workspaces, "merge") as merge:
                    await self.service._finalize_accepted(run, final)
                merge.assert_not_called()
                self.assertEqual(final["status"], "blocked")
                self.assertNotIn("verdict", final)

    async def test_snapshot_tampering_blocks_review_without_stopping_b(self):
        body = await self.send()
        await self.plan(body)
        await self.deliver(body, 4)
        await self.wait_for(lambda: self.ids[2] in self.active)
        run = self.read(body)
        review = workflow.branch_review(run, workflow.latest_work(run)[4])
        snapshot = review["reviewSnapshot"]["deliveries"][0]
        (Path(snapshot["cwd"]) / "file-4.txt").write_text("tampered\n")
        await self.finish_audit(body, 3, "branchReview")
        await self.wait_for(lambda: any(job["stage"] == "branchReview" and job["status"] == "blocked" for job in self.read(body)["jobs"]))
        self.assertIn(self.ids[4], self.active)
        self.assertEqual(self.read(body)["reviewProgress"]["approved"], 0)
        self.assertFalse(any(job["stage"] == "requirementReview" for job in self.read(body)["jobs"]))
        await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")

    async def test_git_partial_review_excludes_b_and_final_merge_contains_both_deliveries(self):
        root = Path(self.group["members"][0]["cwd"])
        WorkspaceManager.git(root, "init")
        for member in (4, 5):
            (root / f"file-{member}.txt").write_text("base\n")
        WorkspaceManager.git(root, "add", "file-4.txt", "file-5.txt")
        WorkspaceManager.git(root, "commit", "-m", "base")
        body = await self.send()
        await self.plan(body)
        b = workflow.latest_work(self.read(body))[5]
        (Path(b["workspace"]["cwd"]) / "file-5.txt").write_text("B still working\n")
        await self.deliver(body, 4, "A\n", git=True)
        await self.wait_for(lambda: self.ids[2] in self.active)
        run = self.read(body)
        review = workflow.branch_review(run, workflow.latest_work(run)[4])
        frozen = review["reviewSnapshot"]["deliveries"][0]
        self.assertEqual((Path(frozen["cwd"]) / "file-4.txt").read_text(), "A\n")
        self.assertEqual((Path(frozen["cwd"]) / "file-5.txt").read_text(), "base\n")
        self.assertEqual((root / "file-4.txt").read_text(), "base\n")
        await self.finish_audit(body, 3, "branchReview")
        await self.deliver(body, 5, "B\n", git=True)
        await self.finish_audit(body, 3, "branchReview")
        await self.wait_for(lambda: self.ids[1] in self.active)
        requirement = next(item for item in self.read(body)["jobs"] if item["stage"] == "requirementReview")
        integrated = Path(requirement["reviewSnapshot"]["repositories"][0]["cwd"])
        self.assertEqual((integrated / "file-4.txt").read_text(), "A\n")
        self.assertEqual((integrated / "file-5.txt").read_text(), "B\n")
        self.assertEqual((root / "file-5.txt").read_text(), "base\n")
        await self.finish_audit(body, 2, "requirementReview")
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        self.assertEqual((root / "file-4.txt").read_text(), "A\n")
        self.assertEqual((root / "file-5.txt").read_text(), "B\n")

    async def test_concurrent_requirements_isolate_review_failures_and_preserve_each_binding(self):
        first = await self.send(text="需求A")
        await self.plan(first, workers=(4,))
        second = await self.send(text="需求B")
        await self.plan(second, workers=(5,), prefix="other-")
        self.assertIn(self.ids[3], self.active)
        self.assertIn(self.ids[4], self.active)
        await self.deliver(first, 4)
        await self.deliver(second, 5)
        await self.finish_audit(first, 3, "branchReview", {"decision": "blocked", "summary": "A审核失败", "evidence": "校验工具失败"})
        await self.wait_for(lambda: self.read(first)["status"] == "blocked")
        await self.finish_audit(second, 3, "branchReview")
        await self.finish_audit(second, 2, "requirementReview")
        await self.finish_audit(second, 1, "review")
        await self.wait_for(lambda: self.read(second)["status"] == "complete")
        self.assertEqual(self.read(first)["status"], "blocked")
        await self.service.control(self.group["id"], first["id"], "retry", self.read(first)["revision"])
        await self.finish_audit(first, 1, "review")
        await self.wait_for(lambda: self.read(first)["status"] == "complete")
        self.assertEqual(sum(tid == self.ids[3] for tid, _, _ in self.sent), 1)
        _, overview = await request(self.app, "GET", self.base + "/overview")
        self.assertEqual(overview["totalReview"]["accepted"], 2)
        self.assertEqual(overview["totalReview"]["pending"], 0)

    async def test_single_task_in_large_group_defaults_to_one_independent_audit(self):
        body = await self.send()
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "小修", "tasks": [
            {"member": 4, "task": "修复输入框", "scope": ["file-4.txt"]},
        ]})
        await self.wait_for(lambda: self.ids[3] in self.active)
        await self.deliver(body, 4)
        await self.finish_audit(body, 1, "branchReview")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        run = self.read(body)
        audits = [job for job in run["jobs"] if job["stage"] in workflow.REVIEW_STAGES]
        self.assertEqual([job["member"] for job in audits if job.get("turnId")], [1])
        self.assertEqual(len([job for job in audits if job.get("reusedFrom")]), 2)
        self.assertEqual(run["mergeCheck"]["status"], "merged")

    async def test_two_member_group_reuses_one_real_audit_across_roles(self):
        code, group = await request(self.app, "PUT", self.base, {**self.config, "revision": 1,
                                                                 "members": self.config["members"][:2]})
        self.assertEqual(code, 200, group)
        body = await self.send(revision=2)
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "小团队兼任审核", "tasks": [
            {"member": 2, "task": "完成独立交付", "scope": ["file-2.txt"]},
        ]})
        await self.wait_for(lambda: self.ids[1] in self.active)
        await self.deliver(body, 2)
        await self.finish_audit(body, 1, "branchReview")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        run = self.read(body)
        audits = [job for job in run["jobs"] if job["stage"] in workflow.REVIEW_STAGES]
        self.assertEqual(len([job for job in audits if job.get("turnId")]), 1)
        self.assertEqual(len([job for job in audits if job.get("reusedFrom")]), 2)
        self.assertEqual(run["mergeCheck"]["status"], "merged")

    async def test_stop_interrupts_bound_review_and_work_but_preserves_other_requirement(self):
        first = await self.send()
        await self.plan(first)
        await self.deliver(first, 4)
        await self.wait_for(lambda: self.ids[2] in self.active)
        second = await self.send(text="继续独立需求")
        await self.plan(second, workers=(2,), requirement_leader=4, task_leader=4, prefix="other-")
        other_turn = self.active[self.ids[1]]
        await self.service.control(self.group["id"], first["id"], "stop", self.read(first)["revision"])
        await self.wait_for(lambda: self.read(first)["status"] == "stopped")
        self.assertEqual(self.active[self.ids[1]], other_turn)
        self.assertNotIn(self.ids[2], self.active)
        self.assertNotIn(self.ids[4], self.active)
        await self.deliver(second, 2)
        await self.finish_audit(second, 4, "branchReview")
        await self.finish_audit(second, 1, "review")
        await self.wait_for(lambda: self.read(second)["status"] == "complete")

    async def test_stop_during_final_snapshot_verification_prevents_source_merge(self):
        root = Path(self.group["members"][0]["cwd"])
        WorkspaceManager.git(root, "init")
        (root / "file-4.txt").write_text("base\n")
        WorkspaceManager.git(root, "add", "file-4.txt")
        WorkspaceManager.git(root, "commit", "-m", "base")
        body = await self.send()
        await self.plan(body, workers=(4,))
        await self.deliver(body, 4, "delivery\n", git=True)
        await self.finish_audit(body, 3, "branchReview")
        await self.finish_audit(body, 2, "requirementReview")
        await self.wait_for(lambda: self.ids[0] in self.active)
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        snapshot = self.service._review_snapshot

        def delayed(run, item):
            if item["stage"] == "review" and item.get("checkingReview"):
                entered.set()
                if not release.wait(timeout=4):
                    raise RuntimeError("review verification timeout")
            return snapshot(run, item)

        with patch.object(self.service, "_review_snapshot", side_effect=delayed):
            with patch.object(self.service.workspaces, "merge", wraps=self.service.workspaces.merge) as merge:
                await self.finish_audit(body, 1, "review")
                await self.wait_for(entered.is_set)
                await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
                release.set()
                await self.wait_for(lambda: self.read(body)["status"] == "stopped")
                merge.assert_not_called()
        self.assertEqual((root / "file-4.txt").read_text(), "base\n")

    async def test_stop_during_merge_preflight_prevents_reused_final_from_merging(self):
        run = make_run(requirement_leader=1, task_leader=1, workers=(4,))
        branch = deliver(run, 4)
        accept(run, workflow.branch_review(run, branch))
        final = run["jobs"][-1]
        self.assertTrue(final["reusedFrom"])
        entered, release = threading.Event(), threading.Event()

        def check(_run):
            entered.set()
            if not release.wait(timeout=4):
                raise RuntimeError("merge preflight timeout")
            return {"status": "passed", "repositories": []}

        with patch.object(self.service.workspaces, "check", side_effect=check):
            with patch.object(self.service.workspaces, "merge") as merge:
                task = asyncio.create_task(self.service._finalize_accepted(run, final))
                try:
                    await self.wait_for(entered.is_set)
                    run["status"] = "stopping"
                finally:
                    release.set()
                    await task
                merge.assert_not_called()
        self.assertEqual(final["status"], "stopped")
        self.assertNotIn("verdict", final)

    async def test_scoped_shell_edits_survive_blocked_retry_without_native_file_events(self):
        root = Path(self.group["members"][3]["cwd"])
        (root / ".gitignore").write_text("/tests/\n")
        (root / "keep.txt").write_text("existing unrelated work")
        (root / "remove.txt").write_text("to delete")
        (root / "change.txt").write_text("before")
        body = await self.send()
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分工", "requirementLeader": 2, "teams": [
            {"title": "交付", "leader": 3, "tasks": [
                {"member": 4, "task": "补齐回归", "scope": [
                    "tests/controls.mjs", "keep.txt", "change.txt", "remove.txt", "missing.txt", "folder"]},
            ]},
        ]})
        worker = self.ids[3]
        await self.wait_for(lambda: worker in self.active)
        self.assertNotIn("scopeBaseline", str(public_run(self.read(body))))
        (root / "tests").mkdir()
        (root / "tests/controls.mjs").write_text("controlled test")
        (root / "folder").mkdir()
        (root / "folder/proof.txt").write_text("browser verification")
        (root / "change.txt").write_text("after!")
        (root / "remove.txt").unlink()
        (root / "keep.txt").touch()
        (root / "concurrent.txt").write_text("another writer")
        await self.finish(worker, {"decision": "blocked", "summary": "等待复测", "next": "复测"})
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        blocked = self.read(body)
        files = ["change.txt", "folder/proof.txt", "remove.txt", "tests/controls.mjs"]
        self.assertEqual(workflow.latest_work(blocked)[4]["changedFiles"], files)
        await self.service.control(self.group["id"], body["id"], "retry", blocked["revision"])
        await self.wait_for(lambda: worker in self.active)
        self.assertIn("tests/controls.mjs", self.sent[-1][1])
        await self.finish(worker, DONE)
        await self.wait_for(lambda: self.ids[0] in self.active)
        branch = workflow.latest_work(self.read(body))[4]
        snapshot = branch["reviewSnapshot"]
        self.assertEqual(snapshot["changedFiles"], files)
        self.assertIsNone(snapshot["fileDigests"]["remove.txt"])
        self.assertEqual((Path(snapshot["cwd"]) / "tests/controls.mjs").read_text(), "controlled test")
        await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")

    async def test_legacy_blocked_retry_recovers_files_from_original_native_turn(self):
        body = await self.send()
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分工", "tasks": [
            {"member": 4, "task": "补齐交付", "scope": ["file-4.txt", "earlier.txt"]},
        ]})
        worker = self.ids[3]
        await self.wait_for(lambda: worker in self.active)
        root = Path(self.group["members"][3]["cwd"])
        (root / "earlier.txt").write_text("carried over")
        (root / "file-4.txt").write_text("original delivery")
        self.threads[worker]["turns"][-1]["items"].append({
            "id": "edit", "type": "fileChange", "status": "completed",
            "changes": [{"path": "file-4.txt", "kind": "add"}],
        })
        await self.finish(worker, {"decision": "blocked", "summary": "未确认交付是否收录"})
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        blocked = self.read(body)
        # The old service kept only the files inherited from an earlier try.
        workflow.latest_work(blocked)[4]["changedFiles"] = ["earlier.txt"]
        self.service.store.save(blocked)
        await self.service.control(self.group["id"], body["id"], "retry", blocked["revision"])
        await self.wait_for(lambda: worker in self.active)
        self.assertIn("已保留的交付文件清单", self.sent[-1][1])
        await self.finish(worker, DONE)
        await self.wait_for(lambda: self.ids[0] in self.active)
        snapshot = workflow.latest_work(self.read(body))[4]["reviewSnapshot"]
        self.assertEqual(snapshot["changedFiles"], ["earlier.txt", "file-4.txt"])
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_reverification_without_new_edits_keeps_original_delivery_files_in_snapshot(self):
        body = await self.send()
        await self.plan(body)
        await self.deliver(body, 4, "original delivery\n")
        await self.finish_audit(body, 3, "branchReview", {"decision": "rework", "summary": "补充验证", "changes": [
            {"member": 4, "reason": "重新核验原有交付，无需改代码"},
        ]})
        await self.wait_for(lambda: self.ids[3] in self.active)
        await self.finish(self.ids[3], DONE)  # No new file-change event for this attempt.
        await self.wait_for(lambda: self.ids[2] in self.active)
        run = self.read(body)
        branch = workflow.latest_work(run)[4]
        review = workflow.branch_review(run, branch)
        self.assertEqual(branch["attempt"], 2)
        self.assertEqual(branch["changedFiles"], ["file-4.txt"])
        frozen = review["reviewSnapshot"]["deliveries"][0]
        self.assertEqual((Path(frozen["cwd"]) / "file-4.txt").read_text(), "original delivery\n")
        self.assertIn(self.ids[4], self.active)
        await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")

    async def test_late_invalid_capture_revokes_only_a_review_while_b_keeps_running(self):
        body = await self.send()
        await self.plan(body)
        await self.deliver(body, 4)
        await self.wait_for(lambda: self.ids[2] in self.active)
        branch = workflow.latest_work(self.read(body))[4]
        detail = self.service.store.detail(branch["id"])
        detail["devwispWorkspaceChanges"] = {branch["turnId"]: [
            {"path": "file-5.txt", "kind": "update", "diff": "+outside A scope"},
        ]}
        self.service.store.save_detail(branch["id"], detail)
        await self.service._captured_delivery(branch["id"], branch["turnId"])
        self.assertEqual(self.read(body)["status"], "active")
        self.assertIn((self.ids[4], self.active[self.ids[4]]), self.service.watching)
        self.assertEqual(workflow.latest_work(self.read(body))[4]["status"], "blocked")
        await self.finish(self.ids[2], ACCEPT)  # Stale approval cannot revive A.
        await self.deliver(body, 5)
        await self.finish_audit(body, 3, "branchReview")
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        self.assertEqual(self.read(body)["reviewProgress"]["approved"], 1)
        await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")

    async def test_late_invalid_capture_after_acceptance_requires_retry_without_auto_dispatch(self):
        body = await self.send()
        await self.plan(body, workers=(4,))
        await self.deliver(body, 4)
        await self.finish_audit(body, 3, "branchReview")
        await self.finish_audit(body, 2, "requirementReview")
        await self.finish_audit(body, 1, "review")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        count = len(self.sent)
        branch = workflow.latest_work(self.read(body))[4]
        detail = self.service.store.detail(branch["id"])
        detail["devwispWorkspaceChanges"] = {branch["turnId"]: [
            {"path": "unexpected.txt", "kind": "add", "diff": "+late capture"},
        ]}
        self.service.store.save_detail(branch["id"], detail)
        await self.service._captured_delivery(branch["id"], branch["turnId"])
        run = self.read(body)
        self.assertEqual(run["status"], "blocked")
        self.assertTrue(run["acceptanceInvalidated"])
        self.assertEqual(len(self.sent), count)
        self.assertFalse(any(job["status"] == "pending" for job in run["jobs"]))
        await self.service.control(self.group["id"], body["id"], "stop", run["revision"])


if __name__ == "__main__":
    unittest.main()
