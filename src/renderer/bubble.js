// Speech bubble (plain DOM over the canvas).
export class Bubble {
  constructor(el) {
    this.el = el;
    this.timer = null;
    this.enabled = true;
  }

  /** @param {string} text  @param {{tag?: string, ms?: number, force?: boolean}} [opts] */
  say(text, opts = {}) {
    if (!this.enabled && !opts.force) return;
    clearTimeout(this.timer);
    this.el.textContent = '';
    if (opts.tag) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = opts.tag;
      this.el.appendChild(tag);
    }
    this.el.appendChild(document.createTextNode(text));
    this.el.hidden = false;
    // next frame so the transition runs
    requestAnimationFrame(() => this.el.classList.add('show'));
    const ms = opts.ms || Math.min(6500, 1800 + text.length * 55);
    this.timer = setTimeout(() => this.hide(), ms);
  }

  hide() {
    clearTimeout(this.timer);
    this.el.classList.remove('show');
    this.timer = setTimeout(() => { this.el.hidden = true; }, 220);
  }

  /** Keep the bubble just above a client-space point (the top of the head). */
  anchor(x, y, width, height) {
    const cx = Math.max(width * 0.3, Math.min(width * 0.7, x));
    this.el.style.left = `${cx}px`;
    this.el.style.top = 'auto';
    this.el.style.bottom = `${Math.max(8, Math.min(height - 30, height - y + 10))}px`;
  }
}
