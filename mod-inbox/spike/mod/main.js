// Throwaway spike: does place:"left" dock into the shipped main layout, does the timer tick while hidden,
// do two copies tick, and does cx.timer.every overlap a slow callback?
import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { exec, window, setShared, checking, theme } from "herdr";

export default class Spike extends View {
  init(_props, cx) {
    this.n = 0;
    this.visible = null;
    this.execOut = "-";
    this.inflight = 0;
    this.maxInflight = 0;
    this.id = Math.random().toString(36).slice(2, 6);
    if (checking()) return;
    cx.timer.every(5000, (cx) => this.tick(cx));
  }

  tick(cx) {
    this.n++;
    this.visible = window()?.visible ?? null;
    this.inflight++;
    this.maxInflight = Math.max(this.maxInflight, this.inflight);
    this.save();
    cx.spawn(async (cx) => {
      const r = await exec("sleep", ["12"], { timeout: 20000 }); // slower than the 5s period
      this.execOut = String(r.code);
      this.inflight--;
      this.save();
      cx.notify();
    });
    cx.notify();
  }

  save() {
    setShared("spike.ticks." + this.id, { n: this.n, visible: this.visible, at: Date.now(), inflight: this.inflight, maxInflight: this.maxInflight });
  }

  async close() { setShared("spike.ticks." + this.id, null); }

  render(_cx) {
    const t = theme();
    return v_flex().size_full().bg(t.surface).p(10).gap(4).text_size(13)
      .child("spike " + this.id)
      .child("ticks " + this.n)
      .child("visible " + this.visible)
      .child("exec " + this.execOut)
      .child("maxInflight " + this.maxInflight);
  }
}
