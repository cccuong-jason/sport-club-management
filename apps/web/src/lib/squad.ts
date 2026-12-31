import { givenName } from '@scm/core/visitor'

/**
 * The short name under each shirt: the given name, and the word before it too when somebody else on
 * the list has the same one ("Van Nam" and "Hoang Nam").
 */
export function shortNames(names: readonly string[]): string[] {
  const given = names.map((n) => givenName(n))
  return names.map((name, i) =>
    given.filter((g) => g === given[i]).length > 1
      ? name.trim().split(/\s+/).slice(-2).join(' ')
      : given[i]!,
  )
}
