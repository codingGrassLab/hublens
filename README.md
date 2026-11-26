# HubLens

Hub genes from a STRING network, in your browser.

Upload `string_interactions.tsv` from STRING (or any two-column list of gene pairs), choose a method and how many genes you want, and get:

- the hub gene network as an image: PNG, JPG, TIFF or SVG, at any size (inches, cm, mm or pixels), 72 to 600 dpi or another resolution, white or transparent background; the resolution is written into the file;
- a ranked table (CSV) of the top N genes;
- the consensus hub genes of several methods: how many of the chosen methods place a gene in their top N.

Nothing is uploaded. The file is read and scored inside the browser tab.

## Methods

18 methods. A method is calculated only when it is chosen.

| Method | Calculated by | Reference |
|---|---|---|
| Degree, Betweenness, Closeness, Harmonic, Eigenvector, PageRank, Subgraph, Laplacian, Core number | NetworkX | [1] |
| MCC, MNC, Radiality, Stress, LAC | cograph (R) | [2], [3], [4], [7] |
| EcCentricity, BottleNeck, EPC, DMNC | HubLens (`python/hublens/core.py`), written from the published definitions | [3], [4], [5], [6] |

- **Ranking.** A higher score ranks higher. Equal scores share a rank (1, 2, 2, 4).
- **Consensus.** Votes are the number of chosen methods that place the gene in their top N. Genes are ordered by votes, then by mean rank across the chosen methods.
- **The network** is treated as undirected and unweighted. Self-interactions and repeated pairs are removed. Interaction scores are not used.

## How it runs

The website runs the package's own files in the browser: `core.py` through Pyodide and `cograph_scores.R` through webR. The website and the package therefore compute with one source. R starts only when a cograph method is chosen.

Genes and interactions are put in a fixed (sorted) order before scoring, so the same network gives the same result however the rows of the file are arranged.

## Run it yourself

```
npm install
npm run dev        # http://localhost:4351/
npm test           # website tests; runs core.py inside Pyodide under Node
npm run test:py    # Python tests (the cograph checks need R)
npm run fixtures   # rewrite fixtures/example_expected.json with Python and R
npm run build      # static site in dist/
```

The cograph methods need R with the cograph package (`install.packages("cograph")`). The package looks for `Rscript` on the PATH; set `HUBLENS_RSCRIPT` to use another command, for example `conda run -n my-r-env Rscript`. Without R, the NetworkX and HubLens methods still run, and the cograph tests are skipped.

## Layout

```
python/hublens/core.py           graph, scoring, ranking, consensus
python/hublens/cograph_scores.R  the cograph call (used by Rscript and by the website)
python/hublens/methods.json      the method list, read by Python and by the website
python/tests                     Python tests
python/make_fixtures.py          scores the example with Python and R
src/engine.ts, src/worker.ts     Pyodide: NumPy, NetworkX (SciPy on demand) and core.py
src/cograph.ts                   webR: cograph and cograph_scores.R
src/core/parse.ts                file reader (STRING export, STRING API table, gene-pair lists)
src/core/graph.ts                numbering of genes and interactions in a fixed order
src/network.ts                   network picture
src/image.ts, src/imagedialog.ts image export: units, dpi, PNG, JPG, TIFF, SVG
src/main.ts                      page logic (upload, one method, consensus)
tests/                           website tests
public/example                   example STRING network (88 human genes, STRING 12.5, score 0.7 or higher)
```

## What the tests check

- NetworkX values pass through unchanged.
- MCC, MNC, DMNC, Stress, LAC, EcCentricity and BottleNeck equal hand-worked values on small networks.
- Shuffling the rows of a file, and swapping the two genes of a row, changes no score.
- `core.py` inside Pyodide gives the same scores, ranks and consensus as ordinary Python and R on the example network.
- Image files carry the size, resolution and transparency that were asked for.

## Known limits

- **BottleNeck** depends on which of several equally short paths is taken. HubLens always takes them in the same (sorted) order, so its result is repeatable, but another program that takes them in a different order will give different scores for some genes.
- **EPC** is a random procedure. The seed is fixed here, so results are repeatable; a run with other random numbers gives different values and a slightly different order.
- **MCC** grows very fast in dense networks. cograph stores it as an ordinary number (about 16 digits), so genes whose MCC differs only beyond that share a rank.
- **Closeness** here is the NetworkX definition. Some tools call the sum of 1 / distance "closeness"; that measure is **Harmonic** here.
- The first use of a cograph method in a browser session downloads R and about 20 R packages (roughly half a minute). Pyodide, webR and the packages are loaded at run time from jsDelivr, webr.r-wasm.org, cran.r-universe.dev and repo.r-wasm.org.
- Tested on human STRING networks of 15 to 688 genes.

## License

MIT. See [LICENSE](LICENSE). The example network comes from STRING [8], which is distributed under CC BY 4.0.

## References

1. Hagberg AA, Schult DA, Swart PJ. Exploring network structure, dynamics, and function using NetworkX. Proceedings of the 7th Python in Science Conference (SciPy 2008), 11–15.
2. Saqr M, López-Pernas S. cograph: Analysis and Visualization of Complex Networks. R package, CRAN, 2026. doi:10.32614/CRAN.package.cograph
3. Chin C-H, Chen S-H, Wu H-H, Ho C-W, Ko M-T, Lin C-Y. cytoHubba: identifying hub objects and sub-networks from complex interactome. BMC Systems Biology 2014; 8(Suppl 4): S11. doi:10.1186/1752-0509-8-S4-S11 (MCC; and the definitions of MNC, DMNC, EPC, BottleNeck, EcCentricity, Radiality and Stress followed here)
4. Lin C-Y, Chin C-H, Wu H-H, Chen S-H, Ho C-W, Ko M-T. Hubba: hub objects analyzer—a framework of interactome hubs identification for network biology. Nucleic Acids Research 2008; 36(Web Server issue): W438–W443. doi:10.1093/nar/gkn257 (MNC, DMNC)
5. Chin C-S, Samanta MP. Global snapshot of a protein interaction network—a percolation based approach. Bioinformatics 2003; 19(18): 2413–2419. doi:10.1093/bioinformatics/btg339 (EPC)
6. Yu H, Kim PM, Sprecher E, Trifonov V, Gerstein M. The importance of bottlenecks in protein networks: correlation with gene essentiality and expression dynamics. PLoS Computational Biology 2007; 3(4): e59. doi:10.1371/journal.pcbi.0030059 (BottleNeck)
7. Li M, Wang J, Chen X, Wang H, Pan Y. A local average connectivity-based method for identifying essential proteins from the network level. Computational Biology and Chemistry 2011; 35(3): 143–150. doi:10.1016/j.compbiolchem.2011.04.002 (LAC)
8. Szklarczyk D, et al. The STRING database in 2023: protein–protein association networks and functional enrichment analyses for any sequenced genome of interest. Nucleic Acids Research 2023; 51(D1): D638–D646. doi:10.1093/nar/gkac1000
9. The Pyodide development team. Pyodide. https://pyodide.org · Stagg GW, et al. webR. https://docs.r-wasm.org/webr/
