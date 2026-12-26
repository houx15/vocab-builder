/** Never put non-neighbouring PDF pages on the same spread. The cover stands alone. */
export function bookSpreads(pages: number[], double: boolean, cover: boolean) {
  const groups: number[][] = []
  for (let i = 0; i < pages.length; i++) {
    const pair = double && !(cover && i === 0) && pages[i + 1] === pages[i] + 1
    groups.push(pair ? [i, ++i] : [i])
  }
  return groups
}
