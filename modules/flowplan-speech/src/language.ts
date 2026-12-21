// Which installed on-device speech model fits the person's language
// (modules/flowplan-speech on Android: the recognizer lists the languages it
// has a model for, BCP 47 like "de-DE"). Pure, for tests.
//
// The exact tag first ("de-AT" for "de-AT"), then the same language in
// another region ("de-DE" for "de-AT"), the language's main region first
// when the list has several ("de-DE" before "de-CH"). null: no model for the
// language – the voice note then gets no text from the phone.
const norm = (tag: string) => tag.trim().replace(/_/g, "-").toLowerCase();
const base = (tag: string) => norm(tag).split("-")[0];

export function pickSpeechLanguage(wanted: string | null | undefined, installed: readonly unknown[] | null | undefined): string | null {
  if (!wanted || !installed?.length) return null;
  const tags = installed.filter((tag): tag is string => typeof tag === "string" && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{1,8})*$/.test(tag.trim())).map((tag) => tag.trim());
  const want = norm(wanted);
  const exact = tags.find((tag) => norm(tag) === want);
  if (exact) return exact;
  const language = base(want);
  const same = tags.filter((tag) => base(tag) === language);
  if (!same.length) return null;
  // "de-DE", "fr-FR", "es-ES": the region that shares the language's name.
  return same.find((tag) => norm(tag) === `${language}-${language}`) ?? same[0];
}
