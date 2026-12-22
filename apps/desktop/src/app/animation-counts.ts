type AnimationSample = Pick<Animation, "playState"> & {
  animationName?: string;
  transitionProperty?: string;
};

// Never use document-provided names or properties as log keys.
export function countAnimations(animations: readonly AnimationSample[]) {
  let runningAnimations = 0;
  const counts = { pulse: 0, spin: 0, toastBars: 0, otherCss: 0, transition: 0, web: 0 };
  for (const animation of animations) {
    if (animation.playState !== "running") continue;
    runningAnimations++;
    const name = animation.animationName;
    if (name === "pulse") counts.pulse++;
    else if (name === "spin") counts.spin++;
    else if (name === "sonner-spin") counts.toastBars++;
    else if (name !== undefined) counts.otherCss++;
    else if (animation.transitionProperty !== undefined) counts.transition++;
    else counts.web++;
  }
  return { runningAnimations, animationCounts: runningAnimations ? counts : undefined };
}
