// "Retro Gaming" becomes #RetroGaming, with capitals so a screen reader can
// tell the words apart. "Security & Privacy" is two subjects, so two hashtags.
export function hashtags(tags: string[]): string[] {
  const names = tags
    .flatMap((tag) => tag.split("&"))
    .map((subject) =>
      subject
        .split(/[^\p{L}\p{N}]+/u)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(""),
    )
    .filter(Boolean);
  return [...new Set(names)].map((name) => `#${name}`);
}
