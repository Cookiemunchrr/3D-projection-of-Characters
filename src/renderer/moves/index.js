// Registers every shared move. Character-specific moves are registered by
// their character (characters/<name>/moves.js).
import './standing.js';
import './locomotion.js';
import './seated.js';
import './idle-variety.js';
import './reactions.js';
import './motion-states.js';

export {
    MEANINGS, defineMove, findMovesByMeaning, getMove, isStateMove, listMenuGroups, listMoveNames, resolvePose,
} from './registry.js';
