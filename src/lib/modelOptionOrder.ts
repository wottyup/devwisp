const gptModel = /^gpt-(\d+(?:\.\d+)*)(?:-([a-z0-9-]+))?$/i
const families = ['astra', 'sol', 'terra', 'luna']

export function sortGptModelOptions<T extends { value: string }>(options: readonly T[]): T[] {
  const models = options.filter(option => gptModel.test(option.value)).sort((left, right) => {
    const a = gptModel.exec(left.value)!
    const b = gptModel.exec(right.value)!
    const version = b[1].localeCompare(a[1], 'en', { numeric: true })
    const family = (name = '') => {
      const index = families.indexOf(name.toLowerCase())
      return index < 0 ? families.length : index
    }
    return version || family(a[2]) - family(b[2]) || left.value.localeCompare(right.value, 'en')
  })
  let index = 0
  // Preserve the positions and order of non-GPT choices from other providers.
  return options.map(option => gptModel.test(option.value) ? models[index++] : option)
}
