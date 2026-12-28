import { Box } from "lucide-react";

export function ModelIcon({ model }) {
  if (!/(?:^|\/)dots(?=\d|[._:-]|$)/i.test(model)) return <Box aria-hidden="true"/>;

  // Vector outline of the Dots Studio favicon at https://studio.dots.ai/
  return <svg viewBox="17 20 96 96" fill="currentColor" aria-hidden="true">
    <path fillRule="evenodd" d="M33 83Q51 45 97 25L84 92ZM47 77L77 82L85 41Q60 57 47 77Z"/>
    <path d="M49 102H89L87 112H51Z"/>
  </svg>;
}
