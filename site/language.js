import english from './english.json'

const page = document.documentElement
const preference = document.querySelector('#language')
const menu = document.querySelector('#language-menu')
const options = [...menu.querySelectorAll('[role="menuitemradio"]')]
const storageKey = 'devwisp:site-language'
const footer = document.querySelector('unified-footer')

export function t(text) {
  return page.lang === 'en' ? english[text] ?? text : text
}

function browserLanguage() {
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language]
  const match = languages.find(language => /^(zh|en)(-|$)/i.test(language))
  return /^zh/i.test(match) ? 'zh-CN' : 'en'
}

function setupMenu(onSelect) {
  const picker = preference.closest('.language-picker')

  function focusOption(option) {
    option.focus({ preventScroll: true })
    if (menu.scrollHeight > menu.clientHeight) {
      menu.scrollTop = option.offsetTop - (menu.clientHeight - option.offsetHeight) / 2
    }
  }

  function close() {
    menu.hidden = true
    preference.setAttribute('aria-expanded', 'false')
  }

  preference.addEventListener('click', () => {
    if (!menu.hidden) return close()
    menu.hidden = false
    preference.setAttribute('aria-expanded', 'true')
    focusOption(menu.querySelector('[aria-checked="true"]'))
  })
  for (const option of options) {
    option.addEventListener('click', () => {
      close()
      onSelect(option.value)
      preference.focus({ preventScroll: true })
    })
  }

  picker.addEventListener('keydown', event => {
    const { key } = event
    if (menu.hidden) {
      if (key !== 'ArrowDown' && key !== 'ArrowUp') return
      preference.click()
    }
    if (key === 'Escape' || key === 'Tab') {
      close()
      preference.focus({ preventScroll: true })
      return
    }
    const index = options.indexOf(event.target)
    let next
    if (key === 'Home') next = options[0]
    else if (key === 'End') next = options.at(-1)
    else if (key === 'ArrowDown') next = options[index + 1] ?? options[0]
    else if (key === 'ArrowUp') next = options[index - 1] ?? options.at(-1)
    else return
    event.preventDefault()
    focusOption(next)
  })

  function dismissOutside(event) {
    if (!menu.hidden && !picker.contains(event.target)) close()
  }
  document.addEventListener('click', dismissOutside)
  document.addEventListener('focusin', dismissOutside)
}

// Translate text in place, keeping whitespace, inline links and player state intact.
function staticCopy() {
  const entries = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (node.parentElement.matches('script, style')) continue
    const text = node.data.trim()
    if (!Object.hasOwn(english, text)) continue
    const original = node.data
    entries.push(() => { node.data = original.replace(text, t(text)) })
  }
  for (const element of document.querySelectorAll('[aria-label], [title], [placeholder], meta[name="description"]')) {
    for (const attribute of ['aria-label', 'title', 'placeholder', 'content']) {
      const text = element.getAttribute(attribute)
      if (text && Object.hasOwn(english, text)) entries.push(() => element.setAttribute(attribute, t(text)))
    }
  }
  const title = document.title
  return () => {
    document.title = t(title)
    for (const update of entries) update()
  }
}

function updateLinks() {
  const repo = 'https://github.com/wottyup/devwisp'
  const docs = repo + '/blob/main/' + (page.lang === 'en' ? 'README.md' : 'README.zh-CN.md')
  const install = docs + (page.lang === 'en' ? '#first-time-setup' : '#首次配置')
  const remote = docs + (page.lang === 'en' ? '#remote-access-and-development' : '#外网访问与远程开发')
  document.querySelector('#navigation a[target]').href = docs
  document.querySelector('#start a').href = install
  document.querySelector('#remote-guide').href = remote
  footer.lang = page.lang
  footer.setAttribute('brand-description', t('在电脑上开发，换到手机继续同一个会话。'))
  footer.setAttribute('explore-links', JSON.stringify([
    { label: t('安装指南'), href: install },
    { label: t('Android 下载'), href: repo + '/releases' },
  ]))
  footer.setAttribute('resource-links', JSON.stringify([
    { label: t('使用文档'), href: docs },
    { label: t('更新记录'), href: repo + '/blob/main/CHANGELOG.md' },
    { label: t('问题反馈'), href: repo + '/issues' },
  ]))
}

export function setupLanguage(refresh) {
  const translate = staticCopy()
  let preferredLanguage
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved === 'zh-CN' || saved === 'en') preferredLanguage = saved
  } catch {}

  const linkedLanguage = new URLSearchParams(location.search).get('lang')
  if (linkedLanguage === 'zh-CN' || linkedLanguage === 'en') preferredLanguage = linkedLanguage

  function apply() {
    page.lang = preferredLanguage ?? browserLanguage()
    preference.value = page.lang
    preference.querySelector('span').textContent = page.lang === 'en' ? 'EN' : '中文'
    for (const option of options) {
      const selected = option.value === preference.value
      option.setAttribute('aria-checked', String(selected))
      if (selected) preference.setAttribute('aria-describedby', option.id)
    }
    translate()
    updateLinks()
    refresh()
  }
  setupMenu(value => {
    preferredLanguage = value
    try {
      localStorage.setItem(storageKey, value)
    } catch {}
    apply()
  })
  window.addEventListener('languagechange', () => {
    if (!preferredLanguage) apply()
  })
  apply()
}
