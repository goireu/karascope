"""FFT/IFFT radix-2 en Python standard (aucune dépendance externe)."""

from __future__ import annotations

import cmath
import math
from functools import lru_cache


@lru_cache(maxsize=8)
def _bit_reversal(n: int) -> tuple[int, ...]:
    bits = n.bit_length() - 1
    order = [0] * n
    for i in range(1, n):
        order[i] = (order[i >> 1] >> 1) | ((i & 1) << (bits - 1))
    return tuple(order)


@lru_cache(maxsize=16)
def _twiddles(n: int) -> tuple[tuple[complex, ...], ...]:
    stages: list[tuple[complex, ...]] = []
    length = 2
    while length <= n:
        half = length // 2
        stages.append(
            tuple(cmath.exp(-2j * math.pi * k / length) for k in range(half))
        )
        length *= 2
    return tuple(stages)


def fft(values: list[complex]) -> list[complex]:
    n = len(values)
    if n < 1 or (n & (n - 1)) != 0:
        raise ValueError("La taille FFT doit être une puissance de 2 non nulle.")
    order = _bit_reversal(n)
    data = [values[order[i]] for i in range(n)]
    stages = _twiddles(n)
    length = 2
    for roots in stages:
        half = length // 2
        for start in range(0, n, length):
            for k in range(half):
                a = data[start + k]
                b = data[start + k + half] * roots[k]
                data[start + k] = a + b
                data[start + k + half] = a - b
        length *= 2
    return data


def ifft(values: list[complex]) -> list[complex]:
    n = len(values)
    conjugate = [value.conjugate() for value in values]
    transformed = fft(conjugate)
    inv_n = 1.0 / n
    return [value.conjugate() * inv_n for value in transformed]
