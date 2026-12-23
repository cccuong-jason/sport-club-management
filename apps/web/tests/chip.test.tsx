import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { Hourglass, MapPin } from 'lucide-react'
import { Badge, Chip, Chips } from '@/components/ui/chip'

describe('Chip and Badge', () => {
  test('a chip is its words behind a decorative icon, and no control', () => {
    const { container } = render(
      <Chips>
        <Chip icon={MapPin}>2.1 km</Chip>
        <Chip icon={Hourglass} tone="warn" small>
          Waiting for you
        </Chip>
      </Chips>,
    )
    expect(container.textContent).toBe('2.1 kmWaiting for you')
    for (const svg of container.querySelectorAll('svg'))
      expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelectorAll('a, button, [tabindex], [role]')).toHaveLength(0)
    const [plain, warn] = container.querySelectorAll('[data-chip]')
    expect(plain?.getAttribute('data-chip')).toBe('neutral')
    expect(warn?.getAttribute('data-chip')).toBe('warn')
    expect(warn?.hasAttribute('data-small')).toBe(true)
  })

  test('a badge shows its number in its tone', () => {
    render(<Badge tone="soft">5</Badge>)
    expect(screen.getByText('5').getAttribute('data-badge')).toBe('soft')
  })

  test('works on the server and without translations (the landing page draws it too)', () => {
    const code = readFileSync('src/components/ui/chip.tsx', 'utf8')
    expect(code).not.toMatch(/^['"]use client/)
    expect(code).not.toMatch(/from 'next-intl|from 'react-dom|useState|useEffect/)
  })
})
