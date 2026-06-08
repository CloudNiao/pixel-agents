import { useEffect, useRef } from 'react';

import { getCharacterSprites } from '../office/sprites/spriteData.js';
import type { SpriteData } from '../office/types.js';
import { Direction } from '../office/types.js';
import { Modal } from './ui/Modal.js';

const AGENTS = [
  'GATEWAY LEAD',
  'OPS LEAD',
  'TERMINAL OPS',
  'MERCHANT CONFIG',
  'TRANSACTION ROUTING',
  'AUTHORIZER',
  'SETTLEMENT',
  'RECONCILIATION',
  'RISK & FRAUD',
  'CHARGEBACK',
  'PCI COMPLIANCE',
  'EMV CERT',
  'ISO8583',
  'HOST INTEGRATION',
  'API INTEGRATION',
  'KEY MANAGEMENT',
  'NOC MONITORING',
  'INCIDENT RESPONSE',
  'LOG ANALYTICS',
  'REPORTING',
  'DEVICE INVENTORY',
  'TERMINAL PARAM',
  'MERCHANT SUPPORT',
  'BATCH CONTROL',
  'REVERSAL WATCH',
  'TIMEOUT WATCH',
  'RELEASE QA',
  'UAT COORDINATOR',
  'KNOWLEDGE BASE',
  'OPTIMIZER',
];

function drawSprite(ctx: CanvasRenderingContext2D, sprite: SpriteData, scale: number): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false;
  const visible: Array<{ x: number; y: number; color: string }> = [];
  for (let y = 0; y < sprite.length; y++) {
    for (let x = 0; x < sprite[y].length; x++) {
      const color = sprite[y][x];
      if (color) visible.push({ x, y, color });
    }
  }
  if (visible.length === 0) return;
  const minX = Math.min(...visible.map((p) => p.x));
  const maxX = Math.max(...visible.map((p) => p.x));
  const minY = Math.min(...visible.map((p) => p.y));
  const maxY = Math.max(...visible.map((p) => p.y));
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const ox = Math.floor((ctx.canvas.width - w * scale) / 2) - minX * scale;
  const oy = Math.floor((ctx.canvas.height - h * scale) / 2) - minY * scale;
  for (const p of visible) {
    ctx.fillStyle = p.color;
    ctx.fillRect(ox + p.x * scale, oy + p.y * scale, scale, scale);
  }
}

function AgentCard({ index, name }: { index: number; name: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const palette = index === 0 ? 0 : ((index - 1) % 5) + 1;
    const hueShift = index >= 6 ? 45 + ((index * 37) % 270) : 0;
    const sprites = getCharacterSprites(palette, hueShift);
    drawSprite(ctx, sprites.reading[Direction.DOWN][index % 2], 4);
  }, [index]);

  return (
    <div className="border border-pixel-hq-card-border bg-pixel-hq-card shadow-pixel min-h-128 p-8 flex flex-col items-center justify-between">
      <div className="text-center text-white leading-tight text-sm">
        <div>{String(index + 1).padStart(2, '0')}</div>
        <div>{name}</div>
        <div>AGENT</div>
      </div>
      <canvas ref={canvasRef} width={96} height={96} className="w-96 h-96" />
    </div>
  );
}

interface AgentRosterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AgentRosterModal({ isOpen, onClose }: AgentRosterModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="PAYMENT GATEWAY AGENTS"
      zIndex={54}
      className="w-[min(96vw,1500px)] max-h-[92vh] overflow-hidden bg-pixel-hq-panel"
    >
      <div className="px-8 pb-8">
        <div className="text-center text-sm text-white/80 mb-12">EDC OPERATIONS WORKFORCE</div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(128px,1fr))] gap-10 overflow-auto max-h-[70vh] pr-4">
          {AGENTS.map((name, index) => (
            <AgentCard key={name} index={index} name={name} />
          ))}
        </div>
      </div>
    </Modal>
  );
}
