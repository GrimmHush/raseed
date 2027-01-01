import { Fragment } from 'react';

/**
 * Where an issue went, from the largest part to the smallest: "A / 2 / 7". The parts are user text and each keeps its own
 * direction: in one run an Arabic floor after a Latin block changed places with the apartment number after it.
 */
export function Place({ parts }: { parts: readonly string[] }) {
  return parts.map((part, i) => <Fragment key={i}>{i > 0 && ' / '}<bdi>{part}</bdi></Fragment>);
}
