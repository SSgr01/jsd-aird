"""Mutual information, greedy minimum redundancy and fold-local selection."""

import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.feature_selection import mutual_info_classif, mutual_info_regression
from sklearn.metrics import mutual_info_score


def information(x, target, discrete, classification, seed):
    # Split mixed data to handle singleton classes and constants without adding jitter to them.
    scores = np.zeros(x.shape[1])
    if len(target) < 4 or np.unique(target).size < 2:
        return scores
    continuous = np.flatnonzero(~discrete)
    k = min(3, len(target) - 1)
    if len(continuous):
        if classification:
            _, ids, counts = np.unique(target, return_inverse=True, return_counts=True)
            if sum(counts > 1) >= 2:
                scores[continuous] = mutual_info_classif(x[:, continuous], ids, random_state=seed, n_neighbors=k)
        else:
            scores[continuous] = mutual_info_regression(x[:, continuous], target, random_state=seed, n_neighbors=k)
    for i in np.flatnonzero(discrete):
        _, labels, sizes = np.unique(x[:, i], return_inverse=True, return_counts=True)
        if classification:
            scores[i] = mutual_info_score(labels, np.unique(target, return_inverse=True)[1])
        elif sum(sizes > 1) >= 2:
            scores[i] = mutual_info_classif(np.asarray(target, float)[:, None], labels,
                                           random_state=seed, n_neighbors=k)[0]
    return scores


def rank_features(x, y, classification, seed, limit, discrete=None):
    varying = np.ptp(x, axis=0) > 0
    if discrete is None:
        discrete = np.asarray([np.unique(col).size <= 2 for col in x.T])
    discrete = np.asarray(discrete) | ~varying
    relevance = information(x, y, discrete, classification, seed)
    relevance[~varying] = 0.
    redundancy = np.zeros_like(relevance)
    order, scores = [], []
    available = varying.copy()
    for step in range(min(limit, int(varying.sum()))):
        gain = relevance - redundancy / max(step, 1)
        chosen = int(np.argmax(np.where(available, gain, -np.inf)))
        order.append(chosen)
        scores.append(float(gain[chosen]))
        available[chosen] = False
        if step + 1 < limit and available.any():
            redundancy[available] += information(x[:, available], x[:, chosen],
                                                 discrete[available], discrete[chosen], seed)
    return relevance, order, scores


class MinimumRedundancySelector(TransformerMixin, BaseEstimator):
    def __init__(self, count, classification, seed):
        self.count = count
        self.classification = classification
        self.seed = seed

    def fit(self, x, y):
        if x.shape[1] > 200:
            raise ValueError("mRMR 编码后最多支持 200 个输入")
        _, selected, self.scores_ = rank_features(x, y, self.classification, self.seed, self.count)
        # Preserve an intercept-only fit if an entire training fold is constant.
        self.selected_ = selected or [0]
        return self

    def transform(self, x):
        return x[:, self.selected_]
