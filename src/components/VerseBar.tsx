export function VerseBar() {
  return (
    <footer
      aria-label="الآية التوجيهية"
      className="fixed inset-x-0 bottom-0 z-[var(--z-verse-bar)] flex h-[var(--verse-bar-height)] items-center justify-center border-t border-[var(--border-brass)] bg-[var(--surface-verse-bar)] px-4 text-center backdrop-blur-sm transition-colors duration-300"
    >
      <p className="font-display text-sm tracking-wide text-[var(--color-cream)] sm:text-base">
        <span>اِصْنَعْ لِنَفْسِكَ فُلْكًا</span>{' '}
        <span className="text-[var(--color-brass)] font-sans text-xs sm:text-sm font-medium">
          (تكوين 6:14)
        </span>
      </p>
    </footer>
  );
}
