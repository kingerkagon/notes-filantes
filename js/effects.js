// Effets visuels : étincelles, ondes de choc, faisceaux de lumière et textes flottants.
// Tout est dessiné en mode additif ('lighter') pour un rendu lumineux.

const MAX_PARTICLES = 500;

// Sprite lumineux (halo radial) mis en cache par couleur : bien plus rapide que shadowBlur.
const spriteCache = new Map();
function glowSprite(color) {
  if (spriteCache.has(color)) return spriteCache.get(color);
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, color);
  grad.addColorStop(0.5, color.replace(/[\d.]+\)$/, '0.25)'));
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  spriteCache.set(color, c);
  return c;
}

const rand = (a, b) => a + Math.random() * (b - a);

export class Effects {
  constructor() {
    this.level = 1; // force des effets (0 à 1)
    this.particles = [];
    this.rings = [];
    this.texts = [];
    this.beams = [];
    this.flash = 0;
  }

  // Gerbe d'étincelles qui jaillit du haut d'une touche
  burst(x, y, color, { count = 26, power = 1, spread = 1 } = {}) {
    const total = Math.round(count * this.level);
    for (let i = 0; i < total && this.particles.length < MAX_PARTICLES; i++) {
      const angle = -Math.PI / 2 + rand(-0.9, 0.9) * spread;
      const speed = rand(180, 520) * power;
      this.particles.push({
        x: x + rand(-6, 6),
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        maxLife: rand(0.45, 1.05),
        size: rand(1.4, 3.2),
        color,
        spark: Math.random() < 0.6,
      });
    }
  }

  ring(x, y, color, maxRadius = 70) {
    this.rings.push({ x, y, color, life: 0, maxLife: 0.55, maxRadius });
  }

  beam(x, w, color) {
    this.beams.push({ x, w, color, life: 0, maxLife: 0.5 });
  }

  text(x, y, label, color, size = 18) {
    this.texts.push({ x, y, label, color, size, life: 0, maxLife: 0.9 });
  }

  // Célébration plein écran (paliers de combo)
  celebrate(w, kbTop, colors) {
    for (let i = 0; i < 7; i++) {
      const x = (w / 8) * (i + 1);
      this.burst(x, kbTop, colors[i % colors.length], { count: 30, power: 1.5, spread: 0.7 });
    }
    this.flash = 1;
  }

  get busy() {
    return this.particles.length || this.rings.length || this.texts.length || this.beams.length || this.flash > 0;
  }

  update(dt) {
    const g = 900;
    this.particles = this.particles.filter((p) => {
      p.life += dt;
      p.vy += g * dt;
      p.vx *= 1 - 1.6 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      return p.life < p.maxLife;
    });
    for (const list of [this.rings, this.texts, this.beams]) {
      for (const e of list) e.life += dt;
    }
    this.rings = this.rings.filter((r) => r.life < r.maxLife);
    this.texts = this.texts.filter((t) => t.life < t.maxLife);
    this.beams = this.beams.filter((b) => b.life < b.maxLife);
    this.flash = Math.max(0, this.flash - dt * 2.5);
  }

  // crowd : atténuation quand beaucoup de touches sont jouées (0 à 1)
  draw(ctx, w, kbTop, crowd = 1) {
    if (!this.busy) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const force = this.level * crowd;
    ctx.globalAlpha = force;

    // Faisceaux verticaux au-dessus des touches réussies
    for (const b of this.beams) {
      const k = 1 - b.life / b.maxLife;
      const h = kbTop * 0.9;
      const grad = ctx.createLinearGradient(0, kbTop, 0, kbTop - h);
      grad.addColorStop(0, b.color.replace(/[\d.]+\)$/, `${0.55 * k})`));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      const bw = b.w * (1 + (1 - k) * 0.6);
      ctx.fillRect(b.x - bw / 2, kbTop - h, bw, h);
    }

    // Ondes de choc
    for (const r of this.rings) {
      const t = r.life / r.maxLife;
      const ease = 1 - (1 - t) ** 3;
      ctx.strokeStyle = r.color.replace(/[\d.]+\)$/, `${(1 - t) * 0.9})`);
      ctx.lineWidth = 3 * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, r.maxRadius * ease, r.maxRadius * ease * 0.35, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Étincelles
    for (const p of this.particles) {
      const k = 1 - p.life / p.maxLife;
      ctx.globalAlpha = Math.min(1, k * 1.4) * force;
      if (p.spark) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size * 0.7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      }
      const s = p.size * 6 * (0.5 + k * 0.5);
      ctx.drawImage(glowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = this.level;

    // Éclair plein écran (célébration)
    if (this.flash > 0) {
      const grad = ctx.createRadialGradient(w / 2, kbTop, 0, w / 2, kbTop, w * 0.7);
      grad.addColorStop(0, `rgba(255,214,10,${0.25 * this.flash})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, kbTop);
    }
    ctx.restore();

    // Textes flottants (« Parfait ! »)
    for (const t of this.texts) {
      const p = t.life / t.maxLife;
      const pop = p < 0.15 ? 0.6 + (p / 0.15) * 0.55 : p < 0.3 ? 1.15 - ((p - 0.15) / 0.15) * 0.15 : 1;
      ctx.save();
      ctx.globalAlpha = p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
      ctx.translate(t.x, t.y - p * 46);
      ctx.scale(pop, pop);
      ctx.font = `700 ${t.size}px -apple-system, "SF Pro Display", "Segoe UI Variable Display", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = t.color;
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#fff';
      ctx.fillText(t.label, 0, 0);
      ctx.restore();
    }
  }
}
