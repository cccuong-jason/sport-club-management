/** A pitch's name whose closing number stays with the word before it: "pitch 7" never breaks. */
export const wholeName = (name: string) => name.replace(/\s+(?=\d+$)/, '\u00a0')
