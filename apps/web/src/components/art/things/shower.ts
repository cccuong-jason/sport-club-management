import { p } from './markup'

/** The head of a shower and its water. */
export const shower = {
  w: 90,
  m:
    p('s-grey fat', 'M-34 0V-88L-22 -100H6L14 -92V-84') +
    p('f-grey', 'M-10 -84H38L46 -68H-18Z') +
    p('sh', 'M-14 -76H42L46 -68H-18Z') +
    p(
      'f-sky',
      'M-12 -58H-6V-40H-12ZM11 -58H17V-34H11ZM34 -58H40V-40H34ZM-1 -30H5V-12H-1ZM23 -26H29V-8H23Z',
    ),
}
