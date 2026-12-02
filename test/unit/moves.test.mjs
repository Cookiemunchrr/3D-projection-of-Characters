// Unit tests for the move registry: definitions, meanings and the menu.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHARACTERS, buildMoveMenu } from '../../src/renderer/characters/index.js';
import {
    MEANINGS, defineMove, findMovesByMeaning, getMove, isStateMove, listMoveNames,
} from '../../src/renderer/moves/index.js';

describe('move registry', () => {
    it('meanings_everyMeaning_hasAtLeastOneMove', () => {
        const unused = MEANINGS.filter((meaning) => !findMovesByMeaning(meaning).length);
        assert.deepEqual(unused, []);
    });

    it('meanings_everyTag_isKnown', () => {
        for (const name of listMoveNames()) {
            for (const meaning of getMove(name).meanings || []) {
                assert.ok(MEANINGS.includes(meaning), `${name}: ${meaning}`);
            }
        }
    });

    it('defineMove_duplicateOrBadName_throws', () => {
        assert.throws(() => defineMove({ name: 'wave', pose: () => {} }), /defined twice/);
        assert.throws(() => defineMove({ name: 'Bad-Name', pose: () => {} }), /lower-case/);
        assert.throws(() => defineMove({ name: 'mystery', meanings: ['furious'], pose: () => {} }), /unknown meaning/);
    });

    it('isStateMove_brainDrivenMoves_false', () => {
        assert.equal(isStateMove('walk'), false);
        assert.equal(isStateMove('drag'), false);
        assert.equal(isStateMove('wave'), true);
    });

    it('buildMoveMenu_character_addsOwnGroup', () => {
        const silverWolf = CHARACTERS.find((character) => character.id === 'silverwolf');
        const groups = buildMoveMenu(silverWolf);
        assert.equal(groups.at(-1).title, 'Silver Wolf\'s own');
        assert.ok(groups.at(-1).moves.some(([name]) => name === 'game'));
        assert.ok(groups.some((group) => group.title === 'Reactions'));
    });
});
