import type { Scene } from '@univerjs/engine-render';

export type ImageOcrResult = { drawingId?: string; sheetName?: string; text?: string };

export function attachImageOcrLabels(
  container: HTMLElement,
  getScene: () => Scene | undefined,
  getResults: () => ImageOcrResult[] | undefined,
  getSheetName?: () => string | undefined,
) {
  const labels = new Map<string, HTMLDivElement>();
  const timer = window.setInterval(() => {
    const results = getResults();
    const scene = results?.length ? getScene() : undefined;
    const canvas = scene?.getEngine()?.getCanvas().getCanvasEle();
    const viewport = scene?.getDefaultViewport();
    const visible = new Set<string>();
    if (scene && canvas && viewport && results) {
      const surface = container.getBoundingClientRect();
      const drawingArea = canvas.getBoundingClientRect();
      const { scaleX, scaleY } = scene.getAncestorScale();
      const sheetName = getSheetName?.();
      for (const image of scene.getAllObjects()) {
        const drawingId = image.oKey.split('#-#')[2];
        const result = drawingId && results.find(item =>
          item.drawingId === drawingId && (!item.sheetName || item.sheetName === sheetName));
        if (!result || !result.text?.trim() || !image.visible || image.width <= 0) continue;
        const x = drawingArea.left - surface.left + viewport.left + (image.left - viewport.viewportScrollX) * scaleX;
        const y = drawingArea.top - surface.top + viewport.top + (image.top - viewport.viewportScrollY) * scaleY;
        const right = x + image.width * scaleX;
        const bottom = y + image.height * scaleY;
        if (right <= 0 || bottom <= 0 || x >= surface.width || y >= surface.height) continue;
        visible.add(image.oKey);
        let label = labels.get(image.oKey);
        if (!label) {
          label = document.createElement('div');
          label.className = 'experiment-canvas-ocr';
          container.append(label);
          labels.set(image.oKey, label);
        }
        if (label.textContent !== result.text) label.textContent = result.text;
        const width = label.offsetWidth;
        const height = label.offsetHeight;
        const fitsRight = right + 8 + width <= surface.width;
        const left = fitsRight ? right + 8 : Math.min(x, surface.width - width);
        const top = fitsRight ? Math.min(y, surface.height - height)
          : bottom + 8 + height <= surface.height ? bottom + 8 : y - height - 8;
        label.style.left = `${Math.max(0, left)}px`;
        label.style.top = `${Math.max(0, top)}px`;
      }
    }
    for (const [key, label] of labels) {
      if (visible.has(key)) continue;
      label.remove();
      labels.delete(key);
    }
  }, 100);

  return () => {
    window.clearInterval(timer);
    for (const label of labels.values()) label.remove();
  };
}
