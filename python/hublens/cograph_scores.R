# HubLens: scores from the R package cograph. This one file is used in both places:
# the Python package runs it with Rscript, the website runs it in the browser (webR).
# HubLens adds no formulas here; every score is cograph::centrality().

# Genes are numbered 1..n; `from` and `to` are the two ends of each interaction.
# Returns text: first line "cograph <version>", then one line per measure,
# "<measure>;<value of gene 1>,<value of gene 2>,..." or "<measure>;NA" when cograph fails on it.
hublens_cograph <- function(n, from, to, measures, seed = 20140101L) {
  adj <- matrix(0, n, n, dimnames = list(as.character(seq_len(n)), as.character(seq_len(n))))
  adj[cbind(from, to)] <- 1
  adj[cbind(to, from)] <- 1
  diag(adj) <- 0
  lines <- paste("cograph", as.character(utils::packageVersion("cograph")))
  for (m in measures) {
    v <- tryCatch({
      r <- cograph::centrality(adj, measures = m, directed = FALSE, epc_seed = seed)
      col <- setdiff(names(r), "node")
      value <- as.numeric(r[[col[1]]])
      value[match(as.character(seq_len(n)), as.character(r$node))]
    }, error = function(e) NULL)
    ok <- !is.null(v) && length(v) == n && all(is.finite(v))
    lines <- c(lines, paste0(m, ";", if (ok) paste(format(v, digits = 17, scientific = TRUE, trim = TRUE), collapse = ",") else "NA"))
  }
  paste(lines, collapse = "\n")
}

# Command line use (from Python): Rscript cograph_scores.R <edge file> <n> <measure,measure,...>
# The edge file has two whitespace-separated integer columns (1-based).
if (sys.nframe() == 0L && !interactive() && length(commandArgs(trailingOnly = TRUE)) >= 3L) {
  a <- commandArgs(trailingOnly = TRUE)
  e <- utils::read.table(a[1], header = FALSE, colClasses = "integer")
  cat(hublens_cograph(as.integer(a[2]), e[[1]], e[[2]], strsplit(a[3], ",", fixed = TRUE)[[1]]), "\n", sep = "")
}
