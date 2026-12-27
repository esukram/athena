/**
 * @athena/domain — the application & domain tier.
 *
 * Pure TypeScript with zero runtime dependencies: entities, value objects,
 * repository ports, domain errors, and use cases, organised by bounded
 * context (curriculum, explorer, speech, training). Presentation (`@athena/api`,
 * `apps/web`) and infrastructure (`apps/server`) both depend on this package;
 * it depends on neither.
 */

export * from './shared/index.js';
export * from './curriculum/index.js';
export * from './explorer/index.js';
export * from './speech/index.js';
export * from './training/index.js';
