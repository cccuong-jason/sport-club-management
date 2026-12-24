import { notFound } from 'next/navigation'

/** Every other address under a language: the not-found page in that language, with its 404. */
export default function UnknownPage() {
  notFound()
}
