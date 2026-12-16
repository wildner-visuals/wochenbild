/* Jahres-Collage: zeichnet ein Plakat aus den kleinen Vorschaubildern, alles im Browser. */
(function () {
  const W = 1080, H = 1350;
  // Spaltenzahl, bei der die Quadrate am größten werden
  function layout(n, w, h, gap) {
    let best = { size: 0 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const size = Math.min((w - gap * (cols - 1)) / cols, (h - gap * (rows - 1)) / rows);
      if (size > best.size) best = { cols, rows, size };
    }
    return best;
  }
  function fit(ctx, text, max, px, font) {
    do { ctx.font = `800 ${px}px ${font}`; px -= 4; } while (ctx.measureText(text).width > max && px > 24);
  }
  function draw(canvas, { title, sub, foot, images }) {
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d'), display = '"Avenir Next Condensed","Roboto Condensed","Arial Narrow",sans-serif', body = '"Avenir Next",-apple-system,system-ui,sans-serif';
    ctx.fillStyle = '#0d0f14'; ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W / 2, -80, 0, W / 2, -80, 900);
    glow.addColorStop(0, 'rgba(47,85,224,.55)'); glow.addColorStop(1, 'rgba(47,85,224,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, 900);
    ctx.fillStyle = '#f1f2f6'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    fit(ctx, title, W - 120, 124, display); ctx.fillText(title, 60, 164);
    ctx.fillStyle = '#c3c8d8'; ctx.font = `600 32px ${body}`; ctx.fillText(sub, 62, 218);
    const top = 262, bottom = 1270, gap = images.length > 40 ? 8 : 14, n = images.length;
    const l = layout(n, W - 120, bottom - top, gap), high = l.rows * l.size + gap * (l.rows - 1), y0 = top + (bottom - top - high) / 2;
    images.forEach((img, i) => {
      const r = Math.floor(i / l.cols), inRow = r === l.rows - 1 ? n - r * l.cols : l.cols;
      const x = (W - inRow * l.size - gap * (inRow - 1)) / 2 + (i % l.cols) * (l.size + gap), y = y0 + r * (l.size + gap);
      const pad = Math.max(4, l.size * .035), s = l.size - 2 * pad, k = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.fillStyle = '#f8f6f1'; ctx.fillRect(x, y, l.size, l.size);
      ctx.drawImage(img, (img.naturalWidth - k) / 2, (img.naturalHeight - k) / 2, k, k, x + pad, y + pad, s, s);
    });
    ctx.fillStyle = '#a4aabd'; ctx.font = `600 26px ${body}`; ctx.textAlign = 'center'; ctx.fillText(foot, W / 2, 1318);
  }
  window.WBCollage = { draw, layout };
})();
