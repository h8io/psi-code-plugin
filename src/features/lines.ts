/** Lines of a text, ended by `\n`, `\r\n` or a lone `\r`, as cfg-psi counts them. */
export class Lines {
  /** Where each line starts, the first at 0. */
  readonly starts: readonly number[];
  private readonly length: number;

  constructor(text: string) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === "\n") starts.push(i + 1);
      else if (c === "\r") {
        if (text[i + 1] === "\n") i++;
        starts.push(i + 1);
      }
    }
    this.starts = starts;
    this.length = text.length;
  }

  /** The line of `offset`, from 0. */
  lineOf(offset: number): number {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Where line `line`, from 0, ends: before its line break. */
  lineEnd(text: string, line: number): number {
    const next = line + 1 < this.starts.length ? this.starts[line + 1] : this.length;
    let end = next;
    if (end > this.starts[line] && text[end - 1] === "\n") end--;
    if (end > this.starts[line] && text[end - 1] === "\r") end--;
    return end;
  }
}
