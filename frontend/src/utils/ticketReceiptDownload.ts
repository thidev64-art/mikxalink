/**
 * Générateur client-side autonome de reçu de ticket Wi-Fi MIKXALINK en image PNG haute définition.
 *
 * Fonctionne 100 % hors ligne et derrière un portail captif Walled Garden (aucune dépendance CDN).
 * Permet à l'acheteur d'enregistrer immédiatement son reçu structuré dans son téléphone
 * afin de ne jamais perdre son code même si l'onglet du portail captif se ferme.
 */

import {
  PublicDeliveredTicketCredentialsDto,
  formatDataLimit,
  formatPlanDuration,
  formatPriceXOF,
} from '../services/publicBuyService';

export interface TicketReceiptImageData {
  orderReference: string;
  amountXOF: number;
  paidAt?: string | null;
  completedAt?: string | null;
  ticket: PublicDeliveredTicketCredentialsDto;
}

export function resolveDeliveredVoucherMode(
  ticket: Pick<PublicDeliveredTicketCredentialsDto, 'voucherMode' | 'code' | 'username' | 'password'>
): 'vc' | 'up' {
  if (ticket.voucherMode === 'vc' || ticket.voucherMode === 'up') {
    return ticket.voucherMode;
  }
  return ticket.password === ticket.code || ticket.password === ticket.username ? 'vc' : 'up';
}

export function buildTicketReceiptFilename(orderReference: string): string {
  const safeRef = (orderReference || 'TICKET').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
  return `Ticket-TikWiFi-${safeRef || 'WIFI'}.png`;
}

function formatReceiptDate(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawTopRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawFittedCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  maxWidth: number,
  initialFontSize: number,
  fontWeight: string,
  fontFamily: string
): void {
  let size = initialFontSize;
  while (size > 18) {
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  ctx.textAlign = 'center';
  ctx.fillText(text, centerX, y);
}

/**
 * Dessine le reçu structuré officiel sur un canvas haute résolution.
 */
export function renderTicketReceiptCanvas(data: TicketReceiptImageData): HTMLCanvasElement {
  const width = 840;
  const voucherMode = resolveDeliveredVoucherMode(data.ticket);
  const dataCap = formatDataLimit(data.ticket.dataLimitBytes);
  const locationLabel = [data.ticket.zoneName, data.ticket.routerName].filter(Boolean).join(' • ');

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Forfait', value: data.ticket.planName },
    { label: 'Durée', value: formatPlanDuration(data.ticket.durationMinutes) },
    { label: 'Montant payé', value: formatPriceXOF(data.amountXOF) },
  ];
  if (data.ticket.rateLimit) {
    rows.push({ label: 'Débit', value: data.ticket.rateLimit });
  }
  if (dataCap) {
    rows.push({ label: 'Volume', value: dataCap });
  }
  if (locationLabel) {
    rows.push({ label: 'Zone / Point Wi-Fi', value: locationLabel });
  }
  rows.push({ label: 'Référence', value: data.orderReference });
  rows.push({
    label: 'Date',
    value: formatReceiptDate(data.completedAt || data.paidAt || data.ticket.completedAt || data.ticket.paidAt),
  });

  const credSectionHeight = voucherMode === 'vc' ? 230 : 280;
  const tableHeight = rows.length * 56 + 24;
  const cardTop = 44;
  const headerHeight = 166;
  const dividerSectionHeight = 56;
  const footerHeight = 138;
  const cardHeight = headerHeight + credSectionHeight + dividerSectionHeight + tableHeight + footerHeight;
  const height = cardTop * 2 + cardHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error("Le contexte graphique Canvas n'est pas disponible sur ce navigateur.");
  }

  // 1. Fond général MIKXALINK Mist Frame
  ctx.fillStyle = '#e4e7ec';
  ctx.fillRect(0, 0, width, height);

  const cardX = 48;
  const cardW = width - 96;

  // 2. Carte ticket principale encadrée avec ombre portée subtile
  ctx.save();
  ctx.shadowColor = 'rgba(11, 11, 14, 0.16)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, cardX, cardTop, cardW, cardHeight, 32);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Bordure marquée Obsidienne #0B0B0E du ticket
  drawRoundedRect(ctx, cardX, cardTop, cardW, cardHeight, 32);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#0b0b0e';
  ctx.stroke();

  // 3. En-tête Obsidienne #0B0B0E MIKXALINK
  drawTopRoundedRect(ctx, cardX, cardTop, cardW, headerHeight, 32);
  ctx.fillStyle = '#0b0b0e';
  ctx.fill();

  // Symbole dossier MIKXALINK dans un cartouche sombre raffiné
  const iconX = cardX + 36;
  const iconY = cardTop + 34;
  drawRoundedRect(ctx, iconX, iconY, 62, 62, 16);
  ctx.fillStyle = '#18181c';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Mini dossier vectoriel fidèle au symbole MIKXALINK
  ctx.save();
  drawRoundedRect(ctx, iconX + 12, iconY + 13, 38, 36, 6);
  ctx.fillStyle = '#2d2d34';
  ctx.fill();
  // Feuilles blanches en éventail
  ctx.save();
  ctx.translate(iconX + 27, iconY + 28);
  ctx.rotate((-8 * Math.PI) / 180);
  drawRoundedRect(ctx, -11, -13, 21, 22, 3);
  ctx.fillStyle = '#f8f9fb';
  ctx.fill();
  ctx.restore();
  drawRoundedRect(ctx, iconX + 25, iconY + 17, 17, 20, 3);
  ctx.fillStyle = '#eceef2';
  ctx.fill();
  // Poche avant asymétrique fumée
  ctx.beginPath();
  ctx.moveTo(iconX + 12, iconY + 25);
  ctx.lineTo(iconX + 28, iconY + 25);
  ctx.lineTo(iconX + 35, iconY + 32);
  ctx.lineTo(iconX + 50, iconY + 32);
  ctx.lineTo(iconX + 50, iconY + 46);
  ctx.quadraticCurveTo(iconX + 50, iconY + 50, iconX + 45, iconY + 50);
  ctx.lineTo(iconX + 17, iconY + 50);
  ctx.quadraticCurveTo(iconX + 12, iconY + 50, iconX + 12, iconY + 46);
  ctx.closePath();
  ctx.fillStyle = 'rgba(24, 24, 28, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  // Titre de marque MIKXALINK (serif éditorial)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 31px "Fraunces", Georgia, "Times New Roman", serif';
  ctx.fillText('MIKXALINK', cardX + 114, cardTop + 62);
  ctx.fillStyle = '#f5b841';
  ctx.font = '600 16px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('REÇU OFFICIEL • PASS WI-FI HOTSPOT', cardX + 114, cardTop + 92);

  // Badge PAYÉ & ACTIVÉ
  drawRoundedRect(ctx, cardX + cardW - 226, cardTop + 42, 190, 44, 22);
  ctx.fillStyle = 'rgba(22, 163, 74, 0.22)';
  ctx.fill();
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#6ee7b7';
  ctx.font = '800 17px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('✓ PAYÉ & ACTIVÉ', cardX + cardW - 131, cardTop + 70);

  // Ligne Mikxa Copper #E86A1C sous en-tête
  ctx.fillStyle = '#e86a1c';
  ctx.fillRect(cardX + 2, cardTop + headerHeight - 8, cardW - 4, 8);

  // 4. Bloc identifiants / code Voucher
  const credY = cardTop + headerHeight + 28;
  const innerX = cardX + 36;
  const innerW = cardW - 72;

  if (voucherMode === 'vc') {
    drawRoundedRect(ctx, innerX, credY, innerW, 180, 24);
    ctx.fillStyle = '#0b0b0e';
    ctx.fill();

    ctx.fillStyle = '#f5b841';
    ctx.font = '800 18px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CODE VOUCHER WI-FI (CODE UNIQUE)', width / 2, credY + 42);

    // Cadre interne du code
    drawRoundedRect(ctx, innerX + 24, credY + 58, innerW - 48, 82, 16);
    ctx.fillStyle = '#16161a';
    ctx.fill();
    ctx.strokeStyle = 'rgba(232, 106, 28, 0.72)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#f5b841';
    drawFittedCenteredText(
      ctx,
      data.ticket.code,
      width / 2,
      credY + 114,
      innerW - 84,
      46,
      '900',
      'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    );

    ctx.fillStyle = '#d4d4d8';
    ctx.font = '500 16px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Saisissez uniquement ce code sur le portail captif Wi-Fi', width / 2, credY + 164);
  } else {
    ctx.fillStyle = '#0b0b0e';
    ctx.font = '800 18px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('IDENTIFIANTS DE CONNEXION HOTSPOT', width / 2, credY + 24);

    // Boîte 1 : Nom d'utilisateur
    drawRoundedRect(ctx, innerX, credY + 44, innerW, 92, 18);
    ctx.fillStyle = '#0b0b0e';
    ctx.fill();
    ctx.fillStyle = '#f5b841';
    ctx.font = '700 15px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText("NOM D'UTILISATEUR (LOGIN)", innerX + 24, credY + 74);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(data.ticket.username, innerX + 24, credY + 116);

    // Boîte 2 : Mot de passe
    drawRoundedRect(ctx, innerX, credY + 150, innerW, 92, 18);
    ctx.fillStyle = '#f7f8fa';
    ctx.fill();
    ctx.strokeStyle = '#e4e7ec';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#6b7280';
    ctx.font = '700 15px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('MOT DE PASSE HOTSPOT', innerX + 24, credY + 180);
    ctx.fillStyle = '#0b0b0e';
    ctx.font = '900 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(data.ticket.password, innerX + 24, credY + 222);
  }

  // 5. Séparateur perforé avec encoches latérales de ticket
  const dividerY = cardTop + headerHeight + credSectionHeight + dividerSectionHeight / 2;

  ctx.save();
  ctx.setLineDash([12, 10]);
  ctx.strokeStyle = '#d1d5db';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cardX + 28, dividerY);
  ctx.lineTo(cardX + cardW - 28, dividerY);
  ctx.stroke();
  ctx.restore();

  // Encoches circulaires gauche et droite
  for (const notchX of [cardX, cardX + cardW]) {
    ctx.beginPath();
    ctx.arc(notchX, dividerY, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#e4e7ec';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0b0b0e';
    ctx.stroke();
  }
  // Nettoyer le trait extérieur des encoches sur le fond
  ctx.fillStyle = '#e4e7ec';
  ctx.fillRect(0, dividerY - 24, cardX - 2, 48);
  ctx.fillRect(cardX + cardW + 2, dividerY - 24, width - (cardX + cardW + 2), 48);

  // 6. Tableau des détails structurés du reçu
  let rowY = dividerY + 46;
  rows.forEach((row, index) => {
    if (index > 0) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(innerX, rowY - 34);
      ctx.lineTo(innerX + innerW, rowY - 34);
      ctx.stroke();
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = '600 20px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(row.label, innerX, rowY);

    ctx.textAlign = 'right';
    ctx.fillStyle = row.label === 'Montant payé' ? '#047857' : '#0b0b0e';
    ctx.font =
      row.label === 'Référence'
        ? '700 20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        : '800 21px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(row.value, innerX + innerW, rowY);

    rowY += 56;
  });

  // 7. Pied de reçu rassurant Mikxa Copper Doux
  const footerBoxY = cardTop + cardHeight - footerHeight + 12;
  drawRoundedRect(ctx, innerX, footerBoxY, innerW, 96, 18);
  ctx.fillStyle = '#fff4ec';
  ctx.fill();
  ctx.strokeStyle = '#f6c8a8';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0b0b0e';
  ctx.font = '700 18px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Conservez cette image dans votre téléphone', width / 2, footerBoxY + 38);
  ctx.fillStyle = '#b84f0f';
  ctx.font = '500 16px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(
    `En cas de perte d'onglet, retrouvez votre ticket avec la réf. ${data.orderReference}`,
    width / 2,
    footerBoxY + 68
  );

  return canvas;
}

/**
 * Génère et télécharge le reçu de ticket Wi-Fi au format image PNG.
 */
export async function downloadTicketReceiptPng(data: TicketReceiptImageData): Promise<string> {
  const filename = buildTicketReceiptFilename(data.orderReference);
  const canvas = renderTicketReceiptCanvas(data);

  const triggerDownload = (href: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
    );
    if (blob) {
      const objectUrl = URL.createObjectURL(blob);
      triggerDownload(objectUrl);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
      return filename;
    }
  }

  const dataUrl = canvas.toDataURL('image/png', 1.0);
  triggerDownload(dataUrl);
  return filename;
}
