import { generateLinearEasing, spring as createSpring } from "motion";
import plugin from "tailwindcss/plugin";

import { fontWeights } from "../src/lib/font-weight.ts";
import { spring } from "../src/lib/springs.ts";

// Base UI waits for CSS transitions before unmounting its portals. Sample Motion's
// springs at build time so those portals keep their native focus and exit lifecycle.
export default plugin(({ addBase }) => {
  const tokens: Record<string, string> = {
    "--fluid-normal": fontWeights.normal,
    "--fluid-semibold": fontWeights.semibold,
  };
  for (const [name, tier] of Object.entries(spring)) {
    const duration = tier.duration * 1000;
    const curve = createSpring({ keyframes: [0, 1], duration, bounce: tier.bounce });
    tokens[`--spring-${name}`] = `${tier.duration}s`;
    tokens[`--spring-${name}-exit`] = `${tier.exit.duration}s`;
    tokens[`--spring-${name}-curve`] = generateLinearEasing(
      (progress) => curve.next(progress * duration).value,
      duration,
    );
  }
  addBase({ ":root": tokens });
});
