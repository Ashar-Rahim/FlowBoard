import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const ONBOARDING_STEPS = ['board', 'invite', 'card', 'view', 'rule'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

interface OnboardingState {
  done: Partial<Record<OnboardingStep, true>>;
  dismissed: boolean;
  /** One-time contextual tips already shown, by key. */
  tips: Record<string, true>;
  complete: (step: OnboardingStep) => void;
  dismiss: () => void;
  /** True the first time it's asked for this key, then false forever. */
  takeTip: (key: string) => boolean;
}

/** First-run checklist progress and one-time tips (this browser). */
export const useOnboarding = create<OnboardingState>()(
  persist(
    (set, get) => ({
      done: {},
      dismissed: false,
      tips: {},
      complete: (step) => !get().done[step] && set((s) => ({ done: { ...s.done, [step]: true } })),
      dismiss: () => set({ dismissed: true }),
      takeTip: (key) => {
        if (get().tips[key]) return false;
        set((s) => ({ tips: { ...s.tips, [key]: true } }));
        return true;
      },
    }),
    { name: 'flowboard-onboarding', version: 1 },
  ),
);

export const completeStep = (step: OnboardingStep) => useOnboarding.getState().complete(step);
