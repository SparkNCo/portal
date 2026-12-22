// The buildwithspark logo, the same files as the marketing site:
// buildwithsparkSvg1 is for dark backgrounds, buildwithsparkSvg2 for light ones.
// `surface` is the color behind the logo. "background" is dark in the dark
// theme and light in the light theme; "card" is the opposite (see the
// html.light block in app/globals.css). The switch is CSS (html.light), so the
// right logo shows on first paint without waiting for next-themes.
type Props = Readonly<{
  surface: "background" | "card";
  className?: string;
}>;

export function BrandLogo({ surface, className = "" }: Props) {
  const darkTheme = surface === "background" ? "/buildwithsparkSvg1.svg" : "/buildwithsparkSvg2.svg";
  const lightTheme = surface === "background" ? "/buildwithsparkSvg2.svg" : "/buildwithsparkSvg1.svg";
  return (
    <>
      <img src={darkTheme} alt="buildwithspark" className={`${className} [.light_&]:hidden`} />
      <img src={lightTheme} alt="" aria-hidden="true" className={`${className} hidden [.light_&]:block`} />
    </>
  );
}
