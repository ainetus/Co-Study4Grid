import { frameTo } from '../frame.mjs';
export default async function (p, { sleep, args }) {
  const [cont, cx, cy, w] = args;
  return frameTo(p, sleep, cont, +cx, +cy, +w);
}
