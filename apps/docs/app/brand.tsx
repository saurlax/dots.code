export const repository = "https://github.com/saurlax/dots.code";

export function Brand() {
  const path = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/brand/";
  return <span className="brand">
    <img className="dark:hidden" src={path + "logo.svg"} width="134" height="20" alt="dots.code"/>
    <img className="hidden dark:block" src={path + "logo-dark.svg"} width="134" height="20" alt="dots.code"/>
  </span>;
}
