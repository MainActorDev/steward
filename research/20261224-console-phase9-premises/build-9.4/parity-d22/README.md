# D22 parity — S9 budget card "Over the hard limit" after the owner's ruling (stage 9.4)

Owner ruling (D22): only in the "Over the hard limit" state, the card's note starts with the released card's sentence
"Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC).", followed
by the OpenTelemetry sentence in the same note. Same method, stubs and measures as `../parity-c3/` (`parity-d22.mjs` is
`parity-c3.mjs` with the S9-hard legs only). 4 legs, light theme (as in C3).

| leg | overlaps built (sketch) | clipped | page overflow | min contrast built (sketch) | below AA | copy diff lines S/B |
|---|---|---|---|---|---|---|
| S9-hard-1600-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 1/1 |
| S9-hard-1280-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 1/1 |
| S9-hard-760-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 1/1 |
| S9-hard-375-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 1/1 |

The one copy diff in every leg is the note: sketch "OpenTelemetry apps spent $27.40: counted for alerts, but the
Console cannot stop them." → built "Model calls are stopped for apps using the budget guard, until the limit is raised
or the month ends (UTC). OpenTelemetry apps spent $27.40: counted for alerts, but the Console cannot stop them." This
diff is the owner's ruling, not a parity defect. The meters, pill, amounts and markers are unchanged from C3.
