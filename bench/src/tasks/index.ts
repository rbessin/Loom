import type { BenchTask } from "../types.ts";
import { blackjack } from "./blackjack.ts";
import { breakout } from "./breakout.ts";
import { flyer } from "./flyer.ts";
import { platformer } from "./platformer.ts";
import { shooter } from "./shooter.ts";
import { sokoban } from "./sokoban.ts";
import { tower } from "./tower.ts";

export const TASKS: readonly BenchTask[] = [platformer, shooter, sokoban, blackjack, tower, breakout, flyer];
