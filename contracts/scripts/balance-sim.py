from itertools import combinations

import numpy as np

GRADES = 16
OUTCOMES = ("tie", "Cutter", "Chooser")
TRIPLES = np.indices((GRADES,) * 3, dtype=np.int8).reshape(3, -1).T
STATES = len(TRIPLES)
# Complementary masks just swap box names. Fix crate 0 in X.
MASKS = sorted(1 | (1 << i) | (1 << j) for i, j in combinations(range(1, 6), 2))
VALUES = [TRIPLES[:, i, None] for i in range(3)] + [TRIPLES[None, :, i] for i in range(3)]


def median(values):
    a, b, c = values
    return np.maximum(np.minimum(a, b), np.minimum(np.maximum(a, b), c))


def x_advantage(mask):
    x = [value for i, value in enumerate(VALUES) if mask & (1 << i)]
    y = [value for i, value in enumerate(VALUES) if (mask & (1 << i)) == 0]
    return np.sign(median(x) - median(y))


def round_codes(advantage, picks):
    # +1 means Chooser won, -1 means Cutter won, 0 means tie.
    return np.take([1, 0, 2], advantage * picks + 1).astype(np.int8)


def statistics(label, duel):
    exact = np.bincount(duel.ravel(), minlength=3) / duel.size
    rng = np.random.default_rng(20261212)
    matches = 1_000_000
    rounds = duel[rng.integers(STATES, size=(matches, 2)), rng.integers(STATES, size=(matches, 2))]
    observed = np.bincount(rounds.ravel(), minlength=3) / rounds.size
    # Identical role outcomes give equal match scores after the role swap.
    draws = np.mean(rounds[:, 0] == rounds[:, 1])
    print(label, "rounds", rounds.size, "matches", matches)
    for name, sim, ex in zip(OUTCOMES, observed, exact):
        print(f"{name}: {sim:.4%} sampled, {ex:.4%} exact")
    print(f"Draws: {draws:.4%} sampled, {exact @ exact:.4%} exact")


def main():
    scores, picks = [], []
    for mask in MASKS:
        advantage = x_advantage(mask)
        # Conditional expected points, with a draw valued at half a win.
        # Equal expected values select canonical X.
        chooser_x = np.where(advantage.sum(axis=0) >= 0, 1, -1)
        picks.append(chooser_x)
        scores.append(-np.einsum("ij,j->i", advantage, chooser_x))
    scores = np.array(scores)
    best = scores.argmax(axis=0)
    assert len(best) == STATES
    full = np.empty((STATES, STATES), dtype=np.int8)
    posterior = np.empty_like(full)
    for i, mask in enumerate(MASKS):
        rows = np.flatnonzero(best == i)
        if rows.size == 0:
            continue
        advantage = x_advantage(mask)[rows]
        full[rows] = round_codes(advantage, picks[i])
        posterior_picks = np.where(advantage.sum(axis=0) >= 0, 1, -1)
        posterior[rows] = round_codes(advantage, posterior_picks)
    statistics("Uniform-prior best responses", full)
    statistics("Chooser updates prior from split; same Cutter", posterior)
    print("Masks and chosen counts:", list(zip(MASKS, np.bincount(best, minlength=len(MASKS)).tolist())))
    mixed = scores[1:]  # Mask 7 keeps all three Cutter grades together.
    print("Known triples with unequal mixed-split EV:", np.count_nonzero(np.ptp(mixed, axis=0)))
    example = np.ravel_multi_index((2, 8, 13), (GRADES,) * 3)
    print("Example Cutter grades 2/8/13; expected net wins per 4096 unknown triples:")
    print(list(zip(MASKS, scores[:, example].tolist())))


if __name__ == "__main__":
    main()
