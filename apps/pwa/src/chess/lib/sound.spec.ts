import { afterEach, describe, expect, it, vi } from "vitest";
import { playIncorrect, playMiss, unlockAudio } from "./sound.ts";

describe("incorrect-move sound", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses a distinct descending minor second rather than the miss sound", () => {
    const frequencies: number[] = [];

    class FakeAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};

      resume = vi.fn();

      createOscillator() {
        return {
          type: "",
          frequency: {
            setValueAtTime: (frequency: number) => {
              frequencies.push(frequency);
            },
          },
          connect: (node: unknown) => ({ connect: () => node }),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }

      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: () => ({}),
        };
      }
    }

    vi.stubGlobal("window", { AudioContext: FakeAudioContext });
    unlockAudio();
    playIncorrect(true);
    expect(frequencies).toEqual([311.13, 277.18]);
    expect(frequencies[0]).toBeGreaterThan(frequencies[1]!);

    frequencies.length = 0;
    playMiss(true);
    expect(frequencies).toEqual([233.08, 155.56]);
    expect(frequencies[0]).not.toBe(311.13);
  });
});
