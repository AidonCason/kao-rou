/**
 * 音效：全部用 WebAudio 现场合成，不带任何音频文件（包体小，也没有版权问题）。
 *
 * - 滋滋声是一条常驻的带通白噪声，音量跟着「烤盘上有多少肉在烤、火力多大」变
 * - 油爆声是随机的小噪声脉冲，由场景按滋滋声强度随机触发
 * - 翻面 / 装盘 / 烤糊 / 过关 / 失败 都是短促的合成音
 *
 * 浏览器要求先有用户手势才能出声，所以第一次点击时调 unlock()。
 * 没有 AudioContext 的环境（比如自动化测试）下所有方法都是空操作。
 */

type Wave = OscillatorType;

const MASTER_VOLUME = 0.8;
/** 滋滋声最大音量（相对主音量） */
const SIZZLE_MAX = 0.2;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private sizzleGain: GainNode | null = null;
  private muted = false;

  /** 在用户手势里调用：创建或恢复 AudioContext */
  unlock(): void {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : MASTER_VOLUME;
      this.master.connect(this.ctx.destination);
      this.noise = this.makeNoise(this.ctx);
      this.startSizzle(this.ctx);
      return;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : MASTER_VOLUME, this.ctx.currentTime, 0.02);
    }
  }

  /** 滋滋声强度 0~1：烤盘上没肉就是 0 */
  setSizzle(intensity: number): void {
    if (!this.ctx || !this.sizzleGain) return;
    const target = Math.max(0, Math.min(1, intensity)) * SIZZLE_MAX;
    this.sizzleGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
  }

  /** 油爆：一声很短的高频噪声 */
  crackle(): void {
    this.burst(0.03, 'bandpass', 2400 + Math.random() * 4200, 0.05 + Math.random() * 0.07);
  }

  /** 生肉上烤盘：一声闷响 */
  place(): void {
    this.tone(150, 0.14, 'sine', 0.26, 70);
    this.burst(0.06, 'lowpass', 900, 0.12);
  }

  /** 翻面：一声短促的滋啦 + 轻敲 */
  flip(): void {
    this.burst(0.1, 'bandpass', 3200, 0.18);
    this.tone(210, 0.07, 'triangle', 0.12, 150);
  }

  /** 装盘：清脆的两声叮 */
  serve(): void {
    this.tone(880, 0.22, 'sine', 0.2);
    this.tone(1320, 0.3, 'sine', 0.16, undefined, 0.07);
  }

  /** 烤糊丢掉：一声嘶 + 低沉下滑 */
  burn(): void {
    this.burst(0.4, 'lowpass', 1400, 0.2);
    this.tone(110, 0.26, 'sawtooth', 0.12, 60);
  }

  /** 按钮点击 */
  click(): void {
    this.tone(700, 0.04, 'square', 0.05);
  }

  /** 过关：上行琶音 */
  win(): void {
    [523, 659, 784, 1047].forEach((freq, i) => this.tone(freq, 0.24, 'sine', 0.2, undefined, i * 0.1));
  }

  /** 失败：下行三音 */
  lose(): void {
    [392, 330, 262].forEach((freq, i) => this.tone(freq, 0.28, 'triangle', 0.2, undefined, i * 0.15));
  }

  /** 页面切到后台：停掉所有声音 */
  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  /** 页面回到前台 */
  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private makeNoise(ctx: AudioContext): AudioBuffer {
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private startSizzle(ctx: AudioContext): void {
    if (!this.master || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 4200;
    band.Q.value = 0.7;
    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 1800;
    this.sizzleGain = ctx.createGain();
    this.sizzleGain.gain.value = 0;
    src.connect(band).connect(high).connect(this.sizzleGain).connect(this.master);
    src.start();
  }

  /** 一个带包络的振荡器音；slideTo 让音高在时长内滑过去 */
  private tone(freq: number, duration: number, wave: Wave, volume: number, slideTo?: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(volume, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  /** 一段过滤后的噪声脉冲 */
  private burst(duration: number, filter: BiquadFilterType, freq: number, volume: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const biquad = ctx.createBiquadFilter();
    biquad.type = filter;
    biquad.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(biquad).connect(gain).connect(this.master);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + duration + 0.02);
  }
}
