import { TIMELINE_EFFECT_META } from '../../domain/constants.ts';

export function effectMeta(type: string | undefined) {
  return type && Object.hasOwn(TIMELINE_EFFECT_META, type)
    ? TIMELINE_EFFECT_META[type as keyof typeof TIMELINE_EFFECT_META]
    : undefined;
}
