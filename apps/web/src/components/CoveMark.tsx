import type { SVGProps } from "react";

export function CoveMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <path d="M0 17 7 9l3 1 5-6 3 1 6 9-8-6-2 5-5 3 2-4zM0 20l10-3 5-4 3-1 6 6v2z" />
    </svg>
  );
}
