/** Small synthesized effects. Silent until turned on. */
export class FightSound {
  private ctx: AudioContext | null = null;
  constructor(public on = false) {}

  /** Call from a click: browsers only start audio after one. */
  set(on: boolean): void {
    this.on = on;
    if (on) {
      this.wake();
      this.beep(520, 0.08, "square", 0.05);
    }
  }
  /** Resumes audio when the setting was remembered from an earlier visit. */
  wake(): void {
    if (!this.on || typeof AudioContext === "undefined") return;
    this.ctx ??= new AudioContext();
    void this.ctx.resume();
  }
  close(): void {
    void this.ctx?.close();
    this.ctx = null;
  }

  move = () => this.beep(330, 0.08, "square", 0.06);
  talk = () => this.beep(90 + Math.random() * 40, 0.03, "square", 0.03);
  scratch = () => this.beep(180, 0.15, "triangle", 0.08);
  counter = () => this.beep(110, 0.35, "sawtooth", 0.09);
  entrance = () => [70, 62, 55].forEach((f, i) => this.beep(f, 0.7, "sawtooth", 0.07, i * 0.35));
  hit = () => [620, 470, 310, 160].forEach((f, i) => this.beep(f, 0.12, "square", 0.08, i * 0.06));
  win = () => [392, 494, 587, 784].forEach((f, i) => this.beep(f, 0.3, "square", 0.05, i * 0.14));

  private beep(freq: number, seconds: number, type: OscillatorType, volume: number, delay = 0): void {
    if (!this.on || !this.ctx) return;
    const at = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(at);
    osc.stop(at + seconds);
  }
}
