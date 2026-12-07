export type ResultCard = Readonly<{
  title: string; outcome: string; score: number; label: string; unit: string; scoreColor: string; tier: string;
  comment: string; best: string; loss: string; hall: string; cleared: boolean;
  shareText: string; publicUrl: string; language: string; filename: string;
}>;

function render(card: ResultCard, doc: Document): HTMLCanvasElement {
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  canvas.lang = card.language;
  const width = 900;
  const steps: { text: string; x: number; y: number; font: string; color: string }[] = [];
  let y = 75;
  const bodyFont = '"Hiragino Kaku Gothic ProN", "Noto Sans JP", system-ui, sans-serif';
  const numberFont = 'ui-monospace, monospace';
  const fontFor = (size: number, weight: number, family = bodyFont) => `${weight} ${size}px ${family}`;
  const graphemes = (part: string): readonly string[] => typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(card.language, { granularity: 'grapheme' }).segment(part), g => g.segment)
    : Array.from(part);
  const add = (value: string, size: number, weight: number, color: string, family = bodyFont, limit = 716) => {
    if (!value) return;
    const font = fontFor(size, weight, family); ctx.font = font;
    const push = (line: string) => {
      steps.push({ text: line, x: width / 2, y, font, color });
      y += Math.ceil(size * 1.47);
    };
    for (const part of value.split('\n')) {
      let line = '';
      for (const word of part.includes(' ') ? part.match(/\S+\s*/gu) ?? [] : graphemes(part)) {
        if (line && ctx.measureText(line + word.trimEnd()).width > limit) { push(line.trimEnd()); line = ''; }
        if (ctx.measureText(word.trimEnd()).width > limit) {
          for (const glyph of graphemes(word)) {
            if (line && ctx.measureText(line + glyph).width > limit) { push(line.trimEnd()); line = ''; }
            line += line ? glyph : glyph.trimStart();
          }
        } else line += line ? word : word.trimStart();
      }
      if (line.trim()) push(line.trimEnd());
    }
  };
  add(card.title, 40, 800, '#eaf3f6');
  y += 10; add(card.outcome, 27, 750, '#7be2d1', numberFont);
  y += 30; add(card.label, 32, 580, '#9bb0bf');
  y += 5;
  // Use the same number, typography, and conditional palette as the result view.
  // Measure first so long records never break into separate lines.
  const score = String(card.score);
  let numberSize = 150;
  while (numberSize > 15) {
    ctx.font = fontFor(numberSize, 800, numberFont);
    if (ctx.measureText(score).width <= 706) break;
    numberSize -= 2;
  }
  const scoreY = y;
  const scoreColor = card.cleared ? '#ffe6a5' : card.scoreColor === 'gold' || card.scoreColor === 'rainbow' ? 'score-gradient' : '#ff9778';
  add(score, numberSize, 800, scoreColor, numberFont);
  y += 1;
  add(card.unit, 27, 700, '#8fa9b8', numberFont);
  y += 15;
  const awards: Record<string, string> = { rising: '#a9f5dd', gold: '#ffe6a5', electric: '#baffcf', legend: '#d8ecff', divine: '#fff0c9' };
  add(card.comment, 42, 860, awards[card.tier] ?? '#f4fbff');
  y += 15; add(card.best, 32, 690, '#c0dbe1');
  y += 4; add(card.loss, 27, 550, '#9bb0bf');
  add(card.hall, 32, 750, '#ffe6a5');
  canvas.width = width; canvas.height = y + 60;
  const background = ctx.createLinearGradient(0, 0, 0, canvas.height);
  background.addColorStop(0, '#0d1624'); background.addColorStop(1, '#0b1220');
  ctx.fillStyle = background; ctx.fillRect(0, 0, width, canvas.height);
  ctx.fillStyle = '#0d1522'; ctx.beginPath(); ctx.roundRect(42, 39, 816, canvas.height - 78, 24); ctx.fill();
  ctx.strokeStyle = '#263b4b'; ctx.lineWidth = 2; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const { text, x, y, font, color } of steps) {
    ctx.font = font;
    if (color === 'score-gradient') {
      const grad = card.scoreColor === 'gold' ? ctx.createLinearGradient(0, scoreY, 0, scoreY + numberSize) : ctx.createLinearGradient(170, scoreY, 730, scoreY + numberSize * 0.2);
      const stops = card.scoreColor === 'gold' ? ['#fff7cf','#e6a62e','#fff1ae','#ad6e12','#fbd366','#fff3c4','#c78a29'] : ['#ff8d9e','#ffb575','#fff09a','#91ffb1','#86dcff','#b8b1ff','#f5a1ed'];
      stops.forEach((c, i) => grad.addColorStop(i / (stops.length - 1), c));
      ctx.fillStyle = grad;
    } else ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
  return canvas;
}

export function createResultImageControls(host: HTMLDetailsElement) {
  const doc = host.ownerDocument;
  const save = host.querySelector<HTMLAnchorElement>('[data-result-image-save]')!;
  const intent = host.querySelector<HTMLAnchorElement>('[data-result-image-intent]')!;
  const message = host.querySelector<HTMLElement>('[data-result-image-status]')!;
  let epoch = 0, file: File | null = null, objectUrl = '', current: ResultCard | null = null, busy = false;
  let failed = false, actionLabels = { pending: '', help: '', error: '' };
  const release = () => {
    epoch += 1; current = null; file = null; busy = false; failed = false;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = ''; save.hidden = true; save.removeAttribute('href'); host.open = false;
    host.hidden = true; intent.removeAttribute('href'); message.textContent = '';
  };
  return {
    set(card: ResultCard | null, href: string | null, labels: typeof actionLabels & { save: string; intent: string }) {
      release();
      if (!card || !href) return;
      actionLabels = labels;
      host.querySelector('summary')!.textContent = labels.save;
      save.textContent = labels.save; intent.textContent = labels.intent;
      intent.href = href; host.hidden = false; message.textContent = labels.pending;
      const own = epoch; current = card;
      const fail = () => { if (own === epoch) { failed = true; message.textContent = actionLabels.error; } };
      const generate = () => {
        if (own !== epoch) return;
        try {
          render(card, doc).toBlob(blob => {
            if (own !== epoch) return;
            if (!blob) { fail(); return; }
            try {
              file = typeof File === 'function' ? new File([blob], card.filename, { type: 'image/png' }) : null;
              objectUrl = URL.createObjectURL(blob);
              save.href = objectUrl; save.download = card.filename; save.hidden = false; message.textContent = actionLabels.help;
            } catch { fail(); }
          }, 'image/png');
        } catch { fail(); }
      };
      if (doc.fonts?.status === 'loading') void doc.fonts.ready.then(generate, generate);
      else generate();
    },
    activate(event: MouseEvent, link: HTMLAnchorElement, openText: () => boolean): boolean {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !current ||
          link.getAttribute('aria-disabled') === 'true' || link.closest('[hidden], [inert]')) return false;
      event.preventDefault();
      if (busy) return true;
      if (!objectUrl) {
        host.open = true;
        if (failed) openText();
        return true;
      }
      const nav = doc.defaultView?.navigator;
      const data = { files: file ? [file] : [], text: current.shareText, url: current.publicUrl };
      let canShare = false;
      try { canShare = !!file && typeof nav?.share === 'function' && nav.canShare?.({ files: data.files }) === true && nav.canShare(data) === true; } catch { /* use download */ }
      if (!canShare) { host.open = true; save.click(); openText(); return true; }
      const own = epoch; busy = true;
      const settle = (err?: unknown) => {
        if (own !== epoch) return;
        busy = false;
        if (err && (err as { name?: string }).name !== 'AbortError') host.open = true;
      };
      // Use the user activation before crossing an async boundary.
      try { void Promise.resolve(nav!.share(data)).then(() => settle(), settle); } catch (error) { settle(error); }
      return true;
    },
    dispose: release,
  };
}

const copy: Record<string, readonly [string, string, string]> = {
  ja: ['結果画像を準備中です。', '画像を保存し、Xの投稿画面で添付してください。', '画像を作れませんでした。本文とURLは共有できます。'],
  en: ['Preparing the result image.', 'Save the image, then attach it to your X post.', 'Image unavailable. You can still share the text and link.'],
  de: ['Ergebnisbild wird erstellt.', 'Bild speichern und an den X-Beitrag anhängen.', 'Bild nicht verfügbar. Text und Link bleiben teilbar.'],
  es: ['Preparando la imagen del resultado.', 'Guarda la imagen y adjúntala a la publicación en X.', 'Imagen no disponible. Puedes compartir el texto y el enlace.'],
  fr: ['Préparation de l’image du résultat.', 'Enregistrez l’image puis joignez-la à votre publication sur X.', 'Image indisponible. Le texte et le lien restent partageables.'],
  id: ['Menyiapkan gambar hasil.', 'Simpan gambar lalu lampirkan ke kiriman X.', 'Gambar tidak tersedia. Teks dan tautan masih bisa dibagikan.'],
  it: ['Preparazione dell’immagine del risultato.', 'Salva l’immagine e allegala al post su X.', 'Immagine non disponibile. Puoi condividere testo e link.'],
  ko: ['결과 이미지를 준비 중입니다.', '이미지를 저장한 뒤 X 게시물에 첨부하세요.', '이미지를 만들 수 없습니다. 텍스트와 링크는 공유할 수 있습니다.'],
  'pt-BR': ['Preparando a imagem do resultado.', 'Salve a imagem e anexe-a à publicação no X.', 'Imagem indisponível. Você pode compartilhar o texto e o link.'],
  ru: ['Изображение результата готовится.', 'Сохраните изображение и прикрепите его к публикации в X.', 'Изображение недоступно. Текстом и ссылкой можно поделиться.'],
  th: ['กำลังเตรียมภาพผลลัพธ์', 'บันทึกภาพแล้วแนบในโพสต์บน X', 'ไม่สามารถสร้างภาพได้ แต่ยังแชร์ข้อความและลิงก์ได้'],
  tr: ['Sonuç görseli hazırlanıyor.', 'Görseli kaydedin ve X gönderisine ekleyin.', 'Görsel hazırlanamadı. Metin ve bağlantı paylaşılabilir.'],
  vi: ['Đang chuẩn bị ảnh kết quả.', 'Lưu ảnh rồi đính kèm vào bài đăng trên X.', 'Không tạo được ảnh. Vẫn có thể chia sẻ văn bản và liên kết.'],
  'zh-Hans': ['正在准备结果图片。', '请保存图片，然后在 X 帖子中添加附件。', '无法生成图片，仍可分享文字和链接。'],
  'zh-Hant': ['正在準備結果圖片。', '請儲存圖片，再將它附加到 X 貼文。', '無法產生圖片，仍可分享文字和連結。'],
};
export function resultImageMessages(language: string) {
  const [pending, help, error] = copy[language] ?? copy.en!;
  return { pending, help, error };
}
