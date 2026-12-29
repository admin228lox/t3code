import type { SVGProps } from "react";

/** The app's logo without its background. `assets/fork/icon.svg` holds the same path. */
export function SlymeMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="84"
      viewBox="204 402 829 455"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M246.9 507l137.4 132-137.4 132.2M511.4 620.8l-36 112M652.1 533l-70.6 247M793.6 445.2l-101.2 368.4M886.5 546.9 828 755.4M989.2 620.5l-31.7 109.7" />
    </svg>
  );
}
