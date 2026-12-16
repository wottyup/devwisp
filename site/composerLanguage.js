import { t } from './language.js'
import english from '../src/lib/uiEnglish.json'

// The site renders the demo again when its language changes.
export const getUiLanguage = () => document.documentElement.lang
export const useUiLanguage = getUiLanguage

export function ui(text) {
  if (getUiLanguage() !== 'en') return text
  const label = t(text)
  return label === text ? english[text] ?? text : label
}

export function uiFormat(template, ...values) {
  return ui(template).replace(/\{(\d+)\}/g, (match, index) => values[index] ?? match)
}

export function uiMessage(text) {
  const scheduled = /^定于 (.+) 发送$/.exec(text)
  return scheduled ? uiFormat('定于 {0} 发送', scheduled[1]) : ui(text)
}
