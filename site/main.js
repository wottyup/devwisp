import captions from './captions.json'
import { setupLanguage, t } from './language.js'

// Vite resolves asset URLs here. Only the selected recording and poster are requested.
const media = import.meta.glob('./media/*.{mp4,webp}', { eager: true, import: 'default' })
const page = document.documentElement
const theme = document.querySelector('.theme')
const menu = document.querySelector('.menu')
const navigation = document.querySelector('nav')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const compactVideo = matchMedia('(max-width: 767px)')

// Load the workbench controls as the queue approaches the viewport.
let refreshQueue
const queueLoader = new IntersectionObserver(entries => {
  if (!entries.some(entry => entry.isIntersecting)) return
  queueLoader.disconnect()
  import('./queue.jsx').then(module => {
    refreshQueue = module.refreshQueue
    refreshQueue(page.hasAttribute('data-night'))
  })
}, { rootMargin: '900px 0px' })
queueLoader.observe(document.querySelector('#composer-demo'))

const demos = new Map()
const playbackThreshold = .5

function resumeVisibleDemo() {
  if (document.hidden) return
  let candidate
  for (const [video, demo] of demos) {
    if (!video.paused) {
      demo.updateTime()
      return
    }
    if (demo.ratio < playbackThreshold) continue
    if (!candidate || demo.ratio > candidate.ratio) candidate = demo
  }
  candidate?.syncPlayback()
}

const visibility = new IntersectionObserver((entries) => {
  for (const { target, intersectionRatio, isIntersecting } of entries) {
    demos.get(target).ratio = intersectionRatio
    if (isIntersecting && target.preload === 'none') target.preload = 'metadata'
    if (intersectionRatio < playbackThreshold && !target.paused) target.pause()
  }
  requestAnimationFrame(resumeVisibleDemo)
}, { threshold: [0, playbackThreshold, .75, 1] })

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    for (const video of demos.keys()) video.pause()
  } else resumeVisibleDemo()
})

function labelButton(button, label) {
  button.title = label
  button.setAttribute('aria-label', label)
}

function setNight(night) {
  page.toggleAttribute('data-night', night)
  refreshQueue?.(night)
  labelButton(theme, t(night ? '切换到浅色' : '切换到深色'))
  document.querySelector('unified-footer').setAttribute('theme', night ? 'dark' : 'light')
  document.querySelector('meta[name="theme-color"]').content = night ? '#10131d' : '#f9fbff'
}

theme.addEventListener('click', () => {
  const night = !page.hasAttribute('data-night')
  setNight(night)
  try { localStorage.setItem('devwisp:site-theme', night ? 'night' : 'day') } catch {}
})

function toggleMenu(open) {
  menu.setAttribute('aria-expanded', String(open))
  navigation.classList.toggle('open', open)
}

menu.addEventListener('click', (event) => {
  const open = !navigation.classList.contains('open')
  toggleMenu(open)
  if (open && !event.detail) navigation.querySelector('a').focus()
})
document.addEventListener('click', (event) => {
  if (navigation.classList.contains('open') && !menu.contains(event.target)) toggleMenu(false)
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && navigation.classList.contains('open')) {
    toggleMenu(false)
    menu.focus()
  }
})

function formatTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function createPlayer(section) {
  const cinema = section.querySelector('.cinema')
  const player = cinema.querySelector('.player')
  const viewport = player.querySelector('.viewport')
  const video = player.querySelector('video')
  const watch = player.querySelector('.watch')
  const playback = player.querySelector('.playback-toggle')
  const timeline = player.querySelector('.timeline')
  // Transform animations keep the playing progress on the compositor.
  const progressAnimations = [
    player.querySelector('.timeline-fill').animate(
      [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: 1000, fill: 'both' },
    ),
    player.querySelector('.timeline-thumb').animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }],
      { duration: 1000, fill: 'both' },
    ),
  ]
  for (const animation of progressAnimations) animation.pause()
  const clock = player.querySelector('.clock')
  const fullscreen = player.querySelector('.fullscreen')
  const speed = player.querySelector('.speed')
  const error = player.querySelector('.media-error')
  const chapters = section.querySelectorAll('[data-clip]')
  const steps = [...section.querySelectorAll('[data-start]')]
  const description = cinema.querySelector('figcaption span')
  const translationSetup = section.querySelector('#translation-setup')
  const demo = { ratio: 0, syncPlayback, updateTime, refreshLanguage }
  let wantsPlayback = !reducedMotion.matches && !navigator.connection?.saveData
  let cues
  let pendingSeek = null
  let touchingTimeline = false
  let buffering = false
  let selectedClip
  let recordingLanguage
  // Both language tracks share the same timeline and play-once state.
  const completedClips = new Set()
  const clipPositions = new Map()
  let heldFrame
  let revealFrame

  // A source change clears the video surface before the next frame is composited.
  // Keep one still across rapid switches, without running a second video decoder.
  function holdFrame() {
    cancelAnimationFrame(revealFrame)
    if (heldFrame || !video.currentSrc) return
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime > 0) {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(video, 0, 0)
      heldFrame = canvas
    } else {
      heldFrame = new Image()
      heldFrame.src = video.poster
    }
    heldFrame.className = 'held-frame'
    heldFrame.setAttribute('aria-hidden', 'true')
    video.after(heldFrame)
  }

  function releaseFrame() {
    cancelAnimationFrame(revealFrame)
    heldFrame?.remove()
    heldFrame = null
  }

  function revealVideo() {
    if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
    player.classList.add('has-frame')
    if (!heldFrame) return
    // Give the browser a paint with the decoded frame behind the still.
    cancelAnimationFrame(revealFrame)
    revealFrame = requestAnimationFrame(() => {
      revealFrame = requestAnimationFrame(releaseFrame)
    })
  }

  function paintProgress(time) {
    for (const animation of progressAnimations) animation.currentTime = time * 1000
  }

  function updateProgress() {
    if (pendingSeek || touchingTimeline || !video.duration) return
    timeline.value = String(video.currentTime)
    syncProgress()
  }

  function syncProgress() {
    const playing = !video.paused && !video.ended && !video.seeking && !buffering
      && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && !pendingSeek && !touchingTimeline
    for (const animation of progressAnimations) {
      animation.playbackRate = video.playbackRate
      if (!touchingTimeline) animation.currentTime = (pendingSeek?.time ?? video.currentTime) * 1000
      if (playing) animation.play()
      else animation.pause()
    }
  }

  function updateDuration() {
    timeline.max = String(video.duration || 1)
    timeline.disabled = !video.duration
    for (const animation of progressAnimations) {
      animation.effect.updateTiming({ duration: (video.duration || 1) * 1000 })
    }
    updateTime()
  }

  function updateTime() {
    if (pendingSeek) return
    const cue = cues.findLast(([start]) => video.currentTime >= start)
    const caption = cue[page.lang === 'en' ? 2 : 1]
    if (description.textContent !== caption) {
      description.textContent = caption
      const activeStep = steps.findLast((button) => Number(button.dataset.start) <= video.currentTime)
      for (const button of steps) {
        if (button === activeStep) button.setAttribute('aria-current', 'step')
        else button.removeAttribute('aria-current')
      }
    }
    const duration = video.duration || 0
    const current = video.ended ? Math.ceil(duration) : Math.floor(video.currentTime)
    if (!duration) {
      timeline.value = '0'
      paintProgress(0)
    } else updateProgress()
    const time = `${formatTime(current)} / ${duration ? formatTime(Math.ceil(duration)) : '–:––'}`
    player.classList.toggle('started', video.currentTime > 0 && !video.ended)
    if (clock.textContent !== time) {
      clock.textContent = time
      timeline.setAttribute('aria-valuetext', time)
    }
  }

  function updateButton() {
    syncProgress()
    const label = t(completedClips.has(selectedClip) ? '重新播放' : video.paused ? '播放演示' : '暂停演示')
    labelButton(playback, label)
    watch.setAttribute('aria-label', label)
    playback.querySelector('use').setAttribute('href', video.paused ? '#play' : '#pause')
    player.classList.toggle('playing', !video.paused)
  }

  function syncPlayback() {
    if (!wantsPlayback || completedClips.has(selectedClip) || video.ended || pendingSeek || document.hidden || !demo.ratio) {
      video.pause()
      return
    }
    if (video.readyState === HTMLMediaElement.HAVE_NOTHING) return
    for (const other of demos.keys()) {
      if (other !== video && !other.paused) other.pause()
    }
    const source = video.src
    video.play().catch((reason) => {
      if (reason.name !== 'AbortError' && video.src === source) {
        wantsPlayback = false
        releaseFrame()
        updateButton()
      }
    })
  }

  function selectClip(name) {
    const sameLanguage = recordingLanguage === page.lang
    if (selectedClip === name && sameLanguage && !video.error) {
      syncPlayback()
      return
    }
    if (selectedClip && video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      clipPositions.set(selectedClip, pendingSeek?.time ?? video.currentTime)
    }
    // An off-screen player can wait for visibility before fetching its new language.
    if (selectedClip && !demo.ratio) video.preload = 'none'
    if (sameLanguage && demo.ratio && wantsPlayback) holdFrame()
    else releaseFrame()
    selectedClip = name
    recordingLanguage = page.lang
    pendingSeek?.controller.abort()
    pendingSeek = null
    if (video.src.startsWith('blob:')) URL.revokeObjectURL(video.src)
    for (const chapter of chapters) {
      const active = chapter.dataset.clip === name
      chapter.setAttribute('aria-pressed', String(active))
      document.getElementById(`intro-${chapter.dataset.clip}`).hidden = !active
      if (active) labelClip(chapter)
    }
    cues = captions[name]
    if (translationSetup) translationSetup.hidden = name !== 'translation'
    error.hidden = true
    const asset = './media/' + name + (recordingLanguage === 'en' ? '-en' : '')
    // The README and the player share stable MP4 paths, so invalidate the cached recording together.
    const revision = name === 'plan' ? '?v=2' : ''
    const download = error.querySelector('a')
    download.href = media[asset + '.mp4'] + revision
    download.download = 'DevWisp-' + name + '-' + recordingLanguage + '.mp4'
    video.poster = media[asset + '.webp']
    viewport.style.setProperty('--demo-poster', `url("${video.poster}")`)
    player.classList.remove('has-frame')
    video.src = media[asset + (compactVideo.matches ? '-mobile' : '') + '.mp4'] + revision
    video.playbackRate = video.defaultPlaybackRate
    syncPlayback()
    updateButton()
    updateDuration()
  }

  chapters.forEach((button) => button.addEventListener('click', () => {
    wantsPlayback = true
    selectClip(button.dataset.clip)
  }))
  steps.forEach((button) => button.addEventListener('click', () => {
    seek(Number(button.dataset.start))
    wantsPlayback = true
    syncPlayback()
    cinema.scrollIntoView({ block: 'nearest' })
  }))
  for (const control of [watch, playback]) {
    control.addEventListener('click', () => {
      wantsPlayback = video.paused
      if (wantsPlayback && (completedClips.has(selectedClip) || video.ended)) seek(0)
      if (video.error) video.load()
      syncPlayback()
    })
  }
  player.querySelector('.replay').addEventListener('click', () => {
    seek(0)
    wantsPlayback = true
    syncPlayback()
  })
  video.addEventListener('error', () => {
    releaseFrame()
    error.hidden = false
  })
  video.addEventListener('loadeddata', revealVideo)
  // Some mobile browsers skip loadeddata when data saving is enabled.
  video.addEventListener('playing', revealVideo)
  video.addEventListener('seeked', revealVideo)
  video.addEventListener('loadedmetadata', () => {
    error.hidden = true
    const position = clipPositions.get(selectedClip)
    const source = video.src
    if (position) {
      void seek(Math.min(position, video.duration), { preserveCompletion: true }).then(() => {
        if (video.src === source) resumeVisibleDemo()
      })
    } else resumeVisibleDemo()
  })
  video.addEventListener('play', updateButton)
  video.addEventListener('pause', updateButton)
  video.addEventListener('ended', () => {
    completedClips.add(selectedClip)
    clipPositions.set(selectedClip, video.duration)
    wantsPlayback = false
    updateButton()
    updateTime()
  })
  video.addEventListener('timeupdate', updateTime)
  video.addEventListener('durationchange', updateDuration)
  video.addEventListener('ratechange', syncProgress)
  video.addEventListener('seeking', syncProgress)
  video.addEventListener('seeked', () => {
    buffering = false
    syncProgress()
  })
  video.addEventListener('waiting', () => {
    buffering = true
    syncProgress()
  })
  video.addEventListener('playing', () => {
    buffering = false
    syncProgress()
  })
  // Some static hosts ignore Range headers. Load only the selected clip locally
  // when the user tries to seek on a stream that can't be repositioned.
  async function seek(time, { preserveCompletion = false } = {}) {
    paintProgress(time)
    if (!preserveCompletion) completedClips.delete(selectedClip)
    clipPositions.set(selectedClip, time)
    if (pendingSeek) {
      pendingSeek.time = time
      return
    }
    if (!time || !video.src.startsWith('http') || (video.seekable.length && video.seekable.end(0) > 0)) {
      video.currentTime = time
      updateTime()
      return
    }
    const controller = new AbortController()
    pendingSeek = { controller, time }
    syncProgress()
    try {
      const response = await fetch(video.src, { signal: controller.signal })
      if (!response.ok) throw new Error(response.statusText)
      const blob = await response.blob()
      if (controller.signal.aborted) return
      holdFrame()
      video.src = URL.createObjectURL(blob)
      video.currentTime = pendingSeek.time
      video.playbackRate = video.defaultPlaybackRate
      syncPlayback()
    } catch {
      if (!controller.signal.aborted) error.hidden = false
    } finally {
      if (!controller.signal.aborted) {
        pendingSeek = null
        syncProgress()
      }
    }
  }
  // A range input can emit input on touch-down, before the browser detects a pan.
  timeline.addEventListener('pointerdown', (event) => {
    touchingTimeline = event.pointerType === 'touch'
    syncProgress()
  })
  timeline.addEventListener('pointercancel', () => {
    touchingTimeline = false
    updateProgress()
  })
  timeline.addEventListener('pointerup', () => {
    if (!touchingTimeline) return
    touchingTimeline = false
    seek(timeline.valueAsNumber)
  })
  timeline.addEventListener('input', () => {
    if (touchingTimeline) paintProgress(timeline.valueAsNumber)
    else seek(timeline.valueAsNumber)
  })
  function labelClip(chapter) {
    const title = chapter.textContent.trim()
    video.setAttribute('aria-label', page.lang === 'en' ? `${title} demo` : `${title}演示`)
  }

  function labelSpeed() {
    const rate = video.defaultPlaybackRate
    labelButton(speed, page.lang === 'en'
      ? `Playback speed ${rate}×. Change speed`
      : `播放速度 ${rate} 倍，点击切换`)
  }

  function refreshLanguage() {
    if (selectedClip && recordingLanguage !== page.lang) selectClip(selectedClip)
    else if (selectedClip) updateButton()
    labelSpeed()
    updateFullscreen()
  }

  speed.addEventListener('click', () => {
    const rates = [1, 1.25, 1.5, 2, .75]
    const rate = rates[(rates.indexOf(video.playbackRate) + 1) % rates.length]
    video.defaultPlaybackRate = video.playbackRate = rate
    speed.textContent = `${rate}×`
    labelSpeed()
  })

  function updateFullscreen() {
    const expanded = document.fullscreenElement === cinema || cinema.classList.contains('expanded')
    labelButton(fullscreen, t(expanded ? '退出全屏' : '全屏播放'))
    fullscreen.querySelector('use').setAttribute('href', expanded ? '#shrink' : '#expand')
  }
  fullscreen.addEventListener('click', async () => {
    if (document.fullscreenElement) return document.exitFullscreen()
    if (document.fullscreenEnabled) {
      try { return await cinema.requestFullscreen() } catch {}
    }
    if (video.webkitEnterFullscreen && video.readyState) return video.webkitEnterFullscreen()
    cinema.classList.toggle('expanded')
    updateFullscreen()
  })
  document.addEventListener('fullscreenchange', updateFullscreen)
  player.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && cinema.classList.contains('expanded')) {
      cinema.classList.remove('expanded')
      updateFullscreen()
    }
  })
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
      wantsPlayback = false
      syncPlayback()
    }
  })
  demos.set(video, demo)
  visibility.observe(video)

  return selectClip
}

const selectDesktopClip = createPlayer(document.getElementById('demo'))
const selectAndroidClip = createPlayer(document.getElementById('workflow'))
const translationSetup = document.getElementById('translation-setup')

function selectLinkedDemo() {
  selectDesktopClip('translation')
  translationSetup.open = location.hash === '#translation-setup'
  if (translationSetup.open) translationSetup.scrollIntoView({ block: 'nearest' })
}

const isTranslationLink = () => location.hash === '#translation' || location.hash === '#translation-setup'
window.addEventListener('hashchange', () => {
  if (isTranslationLink()) selectLinkedDemo()
})

const copy = document.querySelector('.command button')
const message = document.querySelector('.command [role="status"]')
const command = document.querySelector('.command code')
let clearMessage

copy.addEventListener('click', async () => {
  clearTimeout(clearMessage)
  try {
    await navigator.clipboard.writeText(command.textContent)
    copy.querySelector('use').setAttribute('href', '#check')
    message.textContent = t('命令已复制')
  } catch {
    const selection = window.getSelection()
    selection.selectAllChildren(command)
    message.textContent = t('已选中命令，请手动复制')
  }
  clearMessage = setTimeout(() => {
    message.textContent = ''
    copy.querySelector('use').setAttribute('href', '#copy')
  }, 2500)
})

setupLanguage(() => {
  setNight(page.hasAttribute('data-night'))
  for (const demo of demos.values()) demo.refreshLanguage()
  message.textContent = ''
})

const linkedDemo = new URLSearchParams(location.search).get('demo')
const linkedChapter = [...document.querySelectorAll('#demo [data-clip]')]
  .find(chapter => chapter.dataset.clip === linkedDemo)
if (isTranslationLink()) selectLinkedDemo()
else selectDesktopClip(linkedChapter?.dataset.clip ?? 'modes')
selectAndroidClip('android')

if (linkedChapter || linkedDemo === 'android') {
  requestAnimationFrame(() => {
    document.getElementById(linkedDemo === 'android' ? 'android-recording' : 'demo')
      .scrollIntoView({ block: 'center' })
  })
}

// Standalone checkouts without the shared workspace use the links inside the host.
const [registerFooter] = Object.values(import.meta.glob('../../unified-footer/dist/index.js', {
  eager: true,
  import: 'registerUnifiedFooter',
}))
registerFooter?.()
