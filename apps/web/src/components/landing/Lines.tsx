import { Fragment } from 'react'

/** A heading that breaks where its message does. The break is a space for who reads it aloud. */
export const Lines = ({ text }: { text: string }) =>
  text.split('\n').map((line, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          {' '}
          <br />
        </>
      )}
      {line}
    </Fragment>
  ))
