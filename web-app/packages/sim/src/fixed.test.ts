import { describe, expect, it } from "vitest";
import { cosT, distance, headingOf, sinT, TRIG_ONE, TURN } from "./fixed";

describe("whole-number trigonometry", () => {
  it("has exact values at the quarter turns", () => {
    expect(sinT(0)).toBe(0);
    expect(cosT(0)).toBe(TRIG_ONE);
    expect(sinT(TURN / 4)).toBe(TRIG_ONE);
    expect(cosT(TURN / 4)).toBe(0);
    expect(sinT(TURN / 2)).toBe(0);
    expect(cosT(TURN / 2)).toBe(-TRIG_ONE);
    expect(sinT((3 * TURN) / 4)).toBe(-TRIG_ONE);
  });

  it("matches the real sine and cosine to the last stored digit", () => {
    for (let h = 0; h < TURN; h++) {
      const angle = (h * 2 * Math.PI) / TURN;
      expect(Math.abs(sinT(h) - Math.sin(angle) * TRIG_ONE)).toBeLessThanOrEqual(0.5001);
      expect(Math.abs(cosT(h) - Math.cos(angle) * TRIG_ONE)).toBeLessThanOrEqual(0.5001);
    }
  });

  it("wraps headings outside one turn", () => {
    expect(sinT(TURN + 100)).toBe(sinT(100));
    expect(cosT(-100)).toBe(cosT(TURN - 100));
  });

  it("finds the heading of a vector", () => {
    expect(headingOf(10, 0)).toBe(0);
    expect(headingOf(0, 10)).toBe(256);
    expect(headingOf(-10, 0)).toBe(512);
    expect(headingOf(0, -10)).toBe(768);
    expect(headingOf(7, 7)).toBe(128);
    expect(headingOf(-7, 7)).toBe(384);
    expect(headingOf(0, 0)).toBe(0);
  });

  it("turns a heading into a vector and back within one step", () => {
    for (let h = 0; h < TURN; h += 3) {
      const back = headingOf(cosT(h), sinT(h));
      const off = Math.min((back - h + TURN) % TURN, (h - back + TURN) % TURN);
      expect(off).toBeLessThanOrEqual(1);
    }
  });

  it("measures distance in whole units", () => {
    expect(distance(300, 400)).toBe(500);
    expect(distance(0, 0)).toBe(0);
    expect(distance(-256, 0)).toBe(256);
  });
});
