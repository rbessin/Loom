import type { BenchTask } from "../types.ts";
import { blackjack } from "./blackjack.ts";
import { breakout } from "./breakout.ts";
import { flyer } from "./flyer.ts";
import { platformer } from "./platformer.ts";
import { shooter } from "./shooter.ts";
import { sokoban } from "./sokoban.ts";
import { tower } from "./tower.ts";
import { arcade } from "./hard/arcade.ts";
import { idle } from "./hard/idle.ts";
import { pinball } from "./hard/pinball.ts";
import { shop } from "./hard/shop.ts";

export const TASKS: readonly BenchTask[] = [platformer, shooter, sokoban, blackjack, tower, breakout, flyer];

/** Harder tier (2026-12-14): multi-scene flow, mouse UI, physics contacts, persistence. No reference solutions yet, so the dry run skips them. */
export const HARD_TASKS: readonly BenchTask[] = [arcade, shop, pinball, idle];

export const ALL_TASKS: readonly BenchTask[] = [...TASKS, ...HARD_TASKS];
