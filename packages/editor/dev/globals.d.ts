// Side-effect CSS imports in the dev harness (main.tsx) — dev/ is typechecked
// (tsconfig include) so the module shape must be declared.
declare module "*.css";
declare module "*.png?url" {
  const url: string;
  export default url;
}
