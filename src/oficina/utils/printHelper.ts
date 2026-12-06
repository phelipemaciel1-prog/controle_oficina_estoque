export function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

function collectDocumentStylesHtml(): string {
  const parts: string[] = [];
  const headNodes = document.querySelectorAll('style, link[rel="stylesheet"]');
  headNodes.forEach(node => {
    parts.push(node.outerHTML);
  });
  return parts.join('\n');
}

function buildPrintableDocumentHtml(
  contentHtml: string,
  title: string,
  pageCss?: string,
  includeToolbar = false
): string {
  const styles = collectDocumentStylesHtml();
  const safeTitle = title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const toolbarHtml = includeToolbar
    ? `<div class="no-print" style="position:sticky;top:0;z-index:9999;background:#1e3a5f;color:#fff;padding:12px 20px;display:flex;align-items:center;justify-content:space-between;font-family:system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.2);">
        <div>
          <strong style="font-size:14px;">${safeTitle}</strong>
          <div style="font-size:12px;color:#fde68a;">Clique no botão ao lado ou pressione Ctrl+P para imprimir ou Salvar como PDF</div>
        </div>
        <button onclick="window.print()" style="background:#10b981;color:#fff;border:none;border-radius:8px;padding:9px 18px;font-weight:700;font-size:13px;cursor:pointer;">
          Imprimir / Salvar PDF (Ctrl+P)
        </button>
      </div>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  ${styles}
  <style>
    @page { ${pageCss || 'margin: 10mm;'} }
    html, body {
      background: #ffffff !important;
      color: #000000 !important;
      margin: 0 !important;
      padding: 0 !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    @media print {
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  ${toolbarHtml}
  ${contentHtml}
</body>
</html>`;
}

export async function printPrintableElement(
  element: HTMLElement | null,
  options: { title: string; pageCss?: string }
): Promise<{ ok: boolean; inIframe: boolean }> {
  const inIframe = isEmbeddedIframe();
  if (!element) {
    try {
      window.print();
      return { ok: !inIframe, inIframe };
    } catch {
      return { ok: false, inIframe };
    }
  }

  try {
    const html = buildPrintableDocumentHtml(element.innerHTML, options.title, options.pageCss, false);
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      document.body.removeChild(iframe);
      window.print();
      return { ok: !inIframe, inIframe };
    }

    doc.open();
    doc.write(html);
    doc.close();

    // Wait for images (QR codes, logo) inside the print iframe to finish loading
    const imgs = Array.from(doc.images || []);
    await Promise.all(
      imgs.map(
        img =>
          new Promise<void>(resolve => {
            if (img.complete) {
              resolve();
              return;
            }
            img.onload = () => resolve();
            img.onerror = () => resolve();
          })
      )
    );

    await new Promise(resolve => setTimeout(resolve, 120));

    iframe.contentWindow.focus();
    iframe.contentWindow.print();

    setTimeout(() => {
      try {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      } catch {
        // ignore
      }
    }, 2500);

    return { ok: !inIframe, inIframe };
  } catch {
    try {
      window.print();
    } catch {
      // ignore
    }
    return { ok: false, inIframe };
  }
}

export function downloadPrintableHtmlFile(
  element: HTMLElement | null,
  options: { title: string; fileName: string; pageCss?: string }
): void {
  if (!element) return;
  const html = buildPrintableDocumentHtml(element.innerHTML, options.title, options.pageCss, true);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = options.fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
