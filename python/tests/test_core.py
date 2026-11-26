"""Checks for hublens.core. Run: python python/tests/test_core.py
The cograph checks need R (set HUBLENS_RSCRIPT, or have Rscript on the PATH)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import networkx as nx  # noqa: E402

from hublens import core  # noqa: E402

NX = [m["id"] for m in core.METHOD_INFO if m["engine"] != "cograph"]
CG = [m["id"] for m in core.METHOD_INFO if m["engine"] == "cograph"]
HAS_R = core.rscript_command() is not None
SMALL = [("a", "b"), ("b", "c"), ("a", "c"), ("c", "d"), ("d", "e"), ("x", "y")]   # triangle + tail, and a pair


def test_methods():
    assert NX == ["Degree", "Betweenness", "Closeness", "Harmonic", "Eigenvector", "PageRank", "Subgraph", "Laplacian", "Core", "EcCentricity", "BottleNeck", "EPC", "DMNC"]
    assert CG == ["MCC", "MNC", "Radiality", "Stress", "LAC"]
    assert core.METHODS == NX + CG


def test_build_graph():
    G = core.build_graph([("B", "A"), ("A", "B"), ("A", "A"), ("C", "A")])
    assert list(G.nodes) == ["A", "B", "C"] and G.graph["edge_order"] == [("A", "B"), ("A", "C")]
    kept = core.build_graph([("B", "A"), ("A", "B"), ("A", "A"), ("C", "A")], keep_order=True)
    assert list(kept.nodes) == ["B", "A", "C"] and kept.graph["edge_order"] == [("B", "A"), ("C", "A")]


def test_networkx_values_pass_through_unchanged():
    G = nx.Graph(nx.karate_club_graph().edges)
    s = core.score(G, NX)
    assert s["Degree"] == {v: float(d) for v, d in G.degree()}
    assert s["Betweenness"] == nx.betweenness_centrality(G)
    assert s["Closeness"] == nx.closeness_centrality(G)
    assert s["Harmonic"] == {v: float(x) for v, x in nx.harmonic_centrality(G).items()}
    assert s["PageRank"] == nx.pagerank(G)
    assert s["Core"] == {v: float(k) for v, k in nx.core_number(G).items()}
    assert list(s) == NX


def test_closeness_does_not_favour_a_small_separate_group():
    """A 6-gene ring apart from a larger group must not outrank the hub of the larger group."""
    G = nx.disjoint_union(nx.star_graph(12), nx.cycle_graph(6))
    r = core.rank(core.score(G, ["Closeness"])["Closeness"])
    assert r[0] == 1 and all(r[v] > 1 for v in range(13, 19))


def test_eccentricity_hand_case():
    """Path a-b-c (3 of 5 genes) and a separate pair x-y (2 of 5 genes)."""
    s = core.score(core.build_graph([("a", "b"), ("b", "c"), ("x", "y")]), ["EcCentricity"])["EcCentricity"]
    assert s == {"a": 0.6 / 2, "b": 0.6 / 1, "c": 0.6 / 2, "x": 0.4 / 1, "y": 0.4 / 1}


def test_bottleneck_hand_case():
    """Path a-b-c-d-e: 5 genes, so a gene needs more than 1.25 genes below it in a tree."""
    s = core.score(core.build_graph([("a", "b"), ("b", "c"), ("c", "d"), ("d", "e")]), ["BottleNeck"])["BottleNeck"]
    assert s == {"a": 1.0, "b": 2.0, "c": 5.0, "d": 2.0, "e": 1.0}


def test_epc_is_repeatable_and_sensible():
    G = core.build_graph([("hub", f"g{i}") for i in range(8)] + [("x", "y")])
    a, b = core.score(G, ["EPC"])["EPC"], core.score(G, ["EPC"])["EPC"]
    assert a == b
    assert a["hub"] == max(a.values()) and all(1.0 <= v <= 9.0 for v in a.values())


def test_dmnc_takes_one_group_when_two_tie():
    """Gene v has partners in two separate pairs (a-b and c-d): one pair counts, not both."""
    G = core.build_graph([("v", "a"), ("v", "b"), ("v", "c"), ("v", "d"), ("a", "b"), ("c", "d")])
    s = core.score(G, ["DMNC"])["DMNC"]
    assert abs(s["v"] - 1 / 2 ** 1.7) < 1e-12
    assert s["a"] == 1 / 2 ** 1.7 and core.score(core.build_graph([("x", "y")]), ["DMNC"])["DMNC"] == {"x": 0.0, "y": 0.0}


def test_row_order_of_the_file_does_not_matter():
    """Shuffled rows, and the two genes of a row swapped, must give exactly the same scores."""
    import random
    rng = random.Random(7)
    G0 = nx.gnp_random_graph(40, 0.15, seed=3)
    pairs = [(f"g{a:02d}", f"g{b:02d}") for a, b in G0.edges]
    methods = ["BottleNeck", "DMNC", "EPC", "Degree", "Betweenness", "EcCentricity", "Harmonic"]
    base = core.score(core.build_graph(pairs), methods)
    for _ in range(4):
        mixed = [(b, a) if rng.random() < 0.5 else (a, b) for a, b in pairs]
        rng.shuffle(mixed)
        again = core.score(core.build_graph(mixed), methods)
        for m in methods:
            assert again[m] == base[m], m
        assert list(core.build_graph(mixed)) == list(core.build_graph(pairs))


def test_cograph_text_is_read():
    version, out = core.parse_cograph_text("cograph 2.7.17\nmcc;2.0e+00,3\nlac;NA\n", ["a", "b"])
    assert version == "2.7.17" and out == {"mcc": {"a": 2.0, "b": 3.0}, "lac": None}


def test_cograph_hand_cases():
    """Values worked out by hand on the small network."""
    if not HAS_R:
        print("      (skipped: R not found)")
        return
    s = core.score(core.build_graph(SMALL), ["MCC", "MNC", "DMNC", "Stress", "LAC", "Degree"])
    assert s["MCC"] == {"a": 2, "b": 2, "c": 3, "d": 2, "e": 1, "x": 1, "y": 1}
    assert s["MNC"] == {"a": 2, "b": 2, "c": 2, "d": 1, "e": 1, "x": 1, "y": 1}
    assert abs(s["DMNC"]["a"] - 1 / 2 ** 1.7) < 1e-12 and s["DMNC"]["d"] == 0
    assert s["Stress"] == {"a": 0, "b": 0, "c": 4, "d": 3, "e": 0, "x": 0, "y": 0}
    assert s["LAC"]["a"] == 1 and abs(s["LAC"]["c"] - 2 / 3) < 1e-12 and s["LAC"]["e"] == 0
    assert s["Degree"]["c"] == 3.0


def test_all_methods_run_on_a_disconnected_network():
    G = core.build_graph(SMALL)
    s = core.score(G, core.METHODS if HAS_R else NX)
    for m in s:
        assert s[m] is not None and len(s[m]) == 7, m


def test_unknown_method():
    try:
        core.score(core.build_graph(SMALL), ["Nonsense"])
        raise AssertionError("unknown method accepted")
    except ValueError:
        pass


def test_rank_ties():
    assert core.rank({"a": 5, "b": 9, "c": 9, "d": 1}) == {"a": 3, "b": 1, "c": 1, "d": 4}
    assert core.rank({"a": 0.1 + 0.2, "b": 0.3}) == {"a": 1, "b": 1}


def test_consensus():
    ranks = {"m1": {"a": 1, "b": 2, "c": 3}, "m2": {"a": 2, "b": 1, "c": 3}, "m3": {"a": 1, "b": 3, "c": 2}, "skipped": None}
    c = core.consensus(ranks, top=1)
    assert c["votes"] == {"a": 2, "b": 1, "c": 0} and c["order"] == ["a", "b", "c"]
    assert abs(c["mean_rank"]["a"] - 4 / 3) < 1e-12
    assert core.consensus(ranks, top=2)["votes"] == {"a": 3, "b": 2, "c": 1}
    assert c["common"] == [] and core.consensus(ranks, top=2)["common"] == ["a"]
    assert core.consensus(ranks, top=3)["common"] == ["a", "b", "c"]
    tied = {"m1": {"a": 1, "b": 2, "c": 2}, "m2": {"a": 2, "b": 1, "c": 3}}
    assert core.consensus(tied, top=2)["common"] == ["a", "b"]           # c is tied at the cut-off in m1 only


def test_json_entry_points():
    out = json.loads(core.score_json(5, json.dumps([[0, 1], [1, 2], [0, 2], [2, 3]]), json.dumps(["Degree", "Betweenness"])))
    assert out["values"]["Degree"] == [2.0, 2.0, 3.0, 1.0, 0.0] and out["ranks"]["Degree"] == [2, 2, 1, 4, 5]
    r = json.loads(core.cograph_text_json(3, "cograph 9.9\nmcc;2,1,1\nlac;NA", json.dumps(["MCC", "LAC"])))
    assert r["cograph"] == "9.9" and r["ranks"]["MCC"] == [1, 2, 2] and r["values"]["LAC"] is None
    c = json.loads(core.consensus_json(json.dumps(out["ranks"]), 1))
    assert c["order"][0] == 2 and c["votes"][2] == 2


if __name__ == "__main__":
    import warnings
    warnings.simplefilter("ignore")
    tests = [f for name, f in sorted(globals().items()) if name.startswith("test_")]
    for f in tests:
        f()
        print("ok  ", f.__name__)
    print(f"{len(tests)} passed (networkx {nx.__version__})" + ("" if HAS_R else "; cograph checks skipped: no R"))
