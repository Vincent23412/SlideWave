export class PresentationController {
  constructor() {
    this.pdf = null;
    this.page = 1;
    this.renderId = 0;
    this.activeRenderTask = null;
    this.onChange = () => {};
    this.onRenderTiming = null;
  }

  get total() { return this.pdf?.numPages ?? 0; }

  async load(pdf) {
    this.pdf = pdf;
    this.page = 1;
    await this.render();
  }

  async goTo(page) {
    if (!this.pdf) return false;
    const next = Math.max(1, Math.min(this.total, page));
    if (next === this.page && this.renderId > 0) return false;
    this.page = next;
    await this.render();
    return true;
  }

  next() { return this.goTo(this.page + 1); }
  previous() { return this.goTo(this.page - 1); }

  async render() {
    const startedAt = this.onRenderTiming ? performance.now() : null;
    const id = ++this.renderId;
    const previousTask = this.activeRenderTask;
    if (previousTask) {
      previousTask.cancel();
      try { await previousTask.promise; } catch (error) { if (error?.name !== 'RenderingCancelledException') throw error; }
    }
    if (id !== this.renderId) return;
    const page = await this.pdf.getPage(this.page);
    if (id !== this.renderId) return;
    const canvas = document.querySelector('#pdf-canvas');
    const stage = document.querySelector('#slide-stage');
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min((stage.clientWidth - 48) / base.width, (stage.clientHeight - 48) / base.height, 2);
    const viewport = page.getViewport({ scale: Math.max(0.1, scale) });
    const context = canvas.getContext('2d');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    canvas.hidden = false;
    document.querySelector('#empty-state').hidden = true;
    const task = page.render({ canvasContext: context, viewport });
    this.activeRenderTask = task;
    try { await task.promise; } catch (error) { if (error?.name !== 'RenderingCancelledException') throw error; }
    if (this.activeRenderTask === task) this.activeRenderTask = null;
    if (id === this.renderId) {
      this.onChange({ page: this.page, total: this.total });
      if (startedAt !== null) this.onRenderTiming?.(performance.now() - startedAt);
    }
  }
}
