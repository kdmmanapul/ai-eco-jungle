// What a creature's action is aimed at, stored in `Creature.goal`. The action says why it moves (canon's eight actions);
// the goal says what it is moving to and what happens when it gets there.

export const GOAL_NONE = 0;
/** The plant on the tile under (targetX, targetY). */
export const GOAL_PLANT = 1;
/** The carcass or drop whose id is `targetId`. */
export const GOAL_ITEM = 2;
/** A place to walk to and then think again. */
export const GOAL_POINT = 3;
/** The next step down the water-distance field; it drinks when it reaches the bank. */
export const GOAL_WATER = 4;
/** The insect colony whose id is `targetId`. */
export const GOAL_COLONY = 5;
/** The grass under its feet. */
export const GOAL_GRAZE = 6;
/** Up a tree, out of reach of anything on foot. */
export const GOAL_HIDE = 7;
/** In a fight it will win, or lose. Settled when the fight's time is up. */
export const GOAL_FIGHT_WIN = 8;
export const GOAL_FIGHT_LOSE = 9;
/** Asleep. */
export const GOAL_SLEEP = 10;
/** The next step toward the ground that stays dry in The Flood. */
export const GOAL_REFUGE = 11;
/** A point a dozen tiles off, walked to in a straight line while looking for food. */
export const GOAL_SEARCH = 12;

// What the movement stage reports to the interaction stage.
export const CONTACT_STRIKE = 1;
export const CONTACT_PLANT = 2;
export const CONTACT_ITEM = 3;
export const CONTACT_DRINK = 4;
export const CONTACT_MATE = 5;
export const CONTACT_FIGHT_END = 6;
export const CONTACT_COLONY = 7;
export const CONTACT_GRAZE = 8;

export const MALE = 0;
export const FEMALE = 1;
