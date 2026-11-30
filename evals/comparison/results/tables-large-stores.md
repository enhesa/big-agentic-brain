
### Store: big2k (hit@5 / hit@1 / MRR per question type; update pass; latency median / p95 ms; load = time to write all memories)

| system:config | direct | situational | look-alike | direct+situational | update pass | write ms | search ms | load time | store size | stored |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 98.4% / 90.0% / 0.939 | 91.6% / 73.2% / 0.807 | 98.1% / 88.7% / 0.931 | 95.0% / 81.6% / 0.873 | 43.1% | 33 / 60 | 16 / 37 | 71 s | n/a | 1897 of 2000 |
| babbulk:default | 98.4% / 89.3% / 0.935 | 91.1% / 73.4% / 0.806 | 100.0% / 90.6% / 0.950 | 94.8% / 81.4% / 0.870 | 48.6% | 0 / 0 | 27 / 46 | 1 s | n/a | 2000 of 2000 |
| babbulk:text_only | 97.3% / 84.3% / 0.898 | 84.8% / 63.2% / 0.717 | 100.0% / 84.9% / 0.921 | 91.0% / 73.8% / 0.807 | 50.0% | 0 / 0 | 38 / 65 | 1 s | n/a | 2000 of 2000 |
| mem0:full | 98.6% / 87.5% / 0.925 | 94.1% / 76.1% / 0.835 | 100.0% / 90.6% / 0.953 | 96.4% / 81.8% / 0.880 | 48.6% | 392 / 1069 | 642 / 800 | 933 s | 14 MB | 2000 of 2000 |
| mempalace:full | 98.4% / 88.4% / 0.931 | 92.7% / 73.9% / 0.813 | 100.0% / 92.5% / 0.959 | 95.6% / 81.1% / 0.872 | 41.7% | 404 / 850 | 286 / 400 | 924 s | 18 MB | 2000 of 2000 |
| mms:full | 97.5% / 85.5% / 0.909 | 92.0% / 72.7% / 0.808 | 90.6% / 81.1% / 0.858 | 94.8% / 79.1% / 0.858 | 15.3% | 686 / 1022 | 403 / 701 | 1360 s | 20 MB | 1938 of 2000 |

### Store: big5k (hit@5 / hit@1 / MRR per question type; update pass; latency median / p95 ms; load = time to write all memories)

| system:config | direct | situational | look-alike | direct+situational | update pass | write ms | search ms | load time | store size | stored |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 98.4% / 88.4% / 0.929 | 89.3% / 70.7% / 0.782 | 98.1% / 88.7% / 0.928 | 93.9% / 79.5% / 0.855 | 41.7% | 38 / 66 | 15 / 34 | 195 s | n/a | 4607 of 5000 |
| babbulk:default | 98.4% / 87.5% / 0.924 | 88.6% / 70.2% / 0.777 | 100.0% / 90.6% / 0.947 | 93.5% / 78.9% / 0.850 | 47.2% | 0 / 0 | 43 / 70 | 2 s | n/a | 5000 of 5000 |
| babbulk:text_only | 95.9% / 81.8% / 0.877 | 81.4% / 58.9% / 0.678 | 100.0% / 83.0% / 0.910 | 88.6% / 70.3% / 0.778 | 48.6% | 0 / 0 | 44 / 70 | 2 s | n/a | 5000 of 5000 |
| mem0:full | 97.7% / 83.0% / 0.896 | 91.1% / 71.8% / 0.796 | 100.0% / 88.7% / 0.943 | 94.4% / 77.4% / 0.846 | 48.6% | 284 / 696 | 790 / 1121 | 1563 s | 37 MB | 5000 of 5000 |
| mempalace:full | 97.5% / 85.5% / 0.908 | 89.5% / 71.8% / 0.790 | 100.0% / 92.5% / 0.962 | 93.5% / 78.6% / 0.849 | 43.1% | 367 / 673 | 291 / 413 | 1920 s | 46 MB | 5000 of 5000 |
| mms:full | 96.4% / 81.6% / 0.877 | 89.1% / 68.6% / 0.769 | 90.6% / 81.1% / 0.858 | 92.7% / 75.1% / 0.823 | 15.3% | 670 / 907 | 302 / 590 | 3232 s | 35 MB | 4852 of 5000 |

### Store: big10k (hit@5 / hit@1 / MRR per question type; update pass; latency median / p95 ms; load = time to write all memories)

| system:config | direct | situational | look-alike | direct+situational | update pass | write ms | search ms | load time | store size | stored |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 98.0% / 86.6% / 0.917 | 87.5% / 68.0% / 0.759 | 98.1% / 88.7% / 0.928 | 92.7% / 77.3% / 0.838 | 41.7% | 45 / 81 | 18 / 37 | 459 s | n/a | 8950 of 10000 |
| babbulk:default | 98.0% / 85.5% / 0.909 | 87.0% / 68.2% / 0.757 | 100.0% / 90.6% / 0.947 | 92.5% / 76.8% / 0.833 | 47.2% | 0 / 0 | 52 / 85 | 4 s | n/a | 10000 of 10000 |
| babbulk:text_only | 94.8% / 78.6% / 0.854 | 78.4% / 55.0% / 0.643 | 100.0% / 83.0% / 0.910 | 86.6% / 66.8% / 0.748 | 48.6% | 0 / 0 | 52 / 83 | 4 s | n/a | 10000 of 10000 |
| mem0:full | 96.8% / 79.5% / 0.868 | 88.6% / 68.0% / 0.764 | 100.0% / 86.8% / 0.931 | 92.7% / 73.8% / 0.816 | 48.6% | 197 / 614 | 1044 / 1440 | 2485 s | 74 MB | 10000 of 10000 |
| mempalace:full | 95.9% / 85.2% / 0.898 | 85.7% / 63.6% / 0.723 | 100.0% / 92.5% / 0.962 | 90.8% / 74.4% / 0.811 | 43.1% | 267 / 582 | 204 / 312 | 2929 s | 90 MB | 10000 of 10000 |
| mms:full | 95.2% / 78.2% / 0.846 | 85.0% / 62.3% / 0.712 | 90.6% / 79.2% / 0.849 | 90.1% / 70.2% / 0.779 | 15.3% | 581 / 924 | 396 / 598 | 5478 s | 60 MB | 9600 of 10000 |

### Store: big50k (hit@5 / hit@1 / MRR per question type; update pass; latency median / p95 ms; load = time to write all memories)

| system:config | direct | situational | look-alike | direct+situational | update pass | write ms | search ms | load time | store size | stored |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 95.9% / 79.1% / 0.863 | 82.7% / 61.8% / 0.701 | 98.1% / 84.9% / 0.898 | 89.3% / 70.5% / 0.782 | 41.7% | 82 / 226 | 52 / 83 | 5034 s | n/a | 41561 of 50000 |
| babbulk:default | 95.7% / 77.5% / 0.850 | 81.6% / 61.6% / 0.694 | 100.0% / 86.8% / 0.914 | 88.6% / 69.5% / 0.772 | 47.2% | 0 / 0 | 131 / 189 | 22 s | n/a | 50000 of 50000 |
| babbulk:text_only | 90.2% / 68.2% / 0.773 | 69.1% / 47.3% / 0.557 | 100.0% / 79.2% / 0.869 | 79.7% / 57.7% / 0.665 | 44.4% | 0 / 0 | 133 / 187 | 22 s | n/a | 50000 of 50000 |
| mem0:full | 92.3% / 70.5% / 0.793 | 80.2% / 54.1% / 0.638 | 100.0% / 83.0% / 0.906 | 86.2% / 62.3% / 0.716 | 44.4% | 88 / 190 | 2492 / 2645 | 4053 s | 372 MB | 50000 of 50000 |
| mempalacebulk:full | 90.2% / 75.0% / 0.815 | 75.0% / 52.7% / 0.613 | 98.1% / 86.8% / 0.921 | 82.6% / 63.9% / 0.714 | 36.1% | 36 / 36 | 106 / 129 | 1804 s | 421 MB | 50000 of 50000 |
| mms:full | 86.1% / 67.0% / 0.747 | 71.1% / 48.2% / 0.567 | 88.7% / 75.5% / 0.818 | 78.6% / 57.6% / 0.657 | 13.9% | 719 / 1274 | 316 / 397 | 37745 s | 224 MB | 44242 of 50000 |

### Paired difference to bab:default, big2k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| babbulk:default minus bab:default | -0.2 (-0.6 to +0.0) | -0.2 (-0.8 to +0.3) | -0.002 (-0.005 to +0.001) | +5.6 (-1.4 to +12.5) |
| babbulk:text_only minus bab:default | -4.0 (-5.5 to -2.7) | -7.8 (-10.0 to -5.8) | -0.065 (-0.081 to -0.052) | +6.9 (-2.8 to +16.7) |
| mem0:full minus bab:default | +1.4 (+0.1 to +2.5) | +0.2 (-2.5 to +3.0) | +0.007 (-0.012 to +0.026) | +5.6 (-8.3 to +18.1) |
| mempalace:full minus bab:default | +0.6 (-0.8 to +2.0) | -0.5 (-3.0 to +1.9) | -0.001 (-0.017 to +0.015) | -1.4 (-12.5 to +9.7) |
| mms:full minus bab:default | -0.2 (-1.9 to +1.4) | -2.5 (-5.5 to +0.5) | -0.014 (-0.036 to +0.006) | -27.8 (-41.7 to -13.9) |

### Paired difference to babbulk:default, big2k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| bab:default minus babbulk:default | +0.2 (+0.0 to +0.6) | +0.2 (-0.3 to +0.8) | +0.002 (-0.001 to +0.005) | -5.6 (-12.5 to +1.4) |
| babbulk:text_only minus babbulk:default | -3.8 (-5.2 to -2.5) | -7.6 (-9.5 to -5.7) | -0.063 (-0.078 to -0.050) | +1.4 (-5.6 to +8.3) |
| mem0:full minus babbulk:default | +1.6 (+0.3 to +2.8) | +0.5 (-2.3 to +3.3) | +0.010 (-0.011 to +0.029) | +0.0 (-12.5 to +12.5) |
| mempalace:full minus babbulk:default | +0.8 (-0.7 to +2.3) | -0.2 (-2.7 to +2.3) | +0.002 (-0.014 to +0.017) | -6.9 (-18.1 to +2.8) |
| mms:full minus babbulk:default | +0.0 (-1.7 to +1.7) | -2.3 (-5.3 to +0.8) | -0.012 (-0.033 to +0.008) | -33.3 (-47.2 to -19.4) |

### Paired difference to bab:default, big5k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| babbulk:default minus bab:default | -0.3 (-0.8 to +0.0) | -0.7 (-1.6 to +0.1) | -0.005 (-0.010 to -0.000) | +5.6 (-1.4 to +12.5) |
| babbulk:text_only minus bab:default | -5.2 (-6.8 to -3.8) | -9.2 (-11.4 to -7.0) | -0.078 (-0.093 to -0.063) | +6.9 (-4.2 to +18.1) |
| mem0:full minus bab:default | +0.6 (-1.0 to +2.0) | -2.2 (-5.2 to +0.9) | -0.009 (-0.030 to +0.011) | +6.9 (-6.9 to +19.4) |
| mempalace:full minus bab:default | -0.3 (-2.0 to +1.4) | -0.9 (-3.6 to +1.7) | -0.006 (-0.025 to +0.012) | +1.4 (-11.1 to +13.9) |
| mms:full minus bab:default | -1.1 (-3.2 to +0.8) | -4.4 (-7.6 to -1.4) | -0.032 (-0.057 to -0.011) | -26.4 (-40.3 to -13.9) |

### Paired difference to babbulk:default, big5k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| bab:default minus babbulk:default | +0.3 (+0.0 to +0.8) | +0.7 (-0.1 to +1.6) | +0.005 (+0.000 to +0.010) | -5.6 (-12.5 to +1.4) |
| babbulk:text_only minus babbulk:default | -4.9 (-6.5 to -3.5) | -8.5 (-10.6 to -6.4) | -0.073 (-0.088 to -0.058) | +1.4 (-6.9 to +9.7) |
| mem0:full minus babbulk:default | +0.9 (-0.7 to +2.4) | -1.5 (-4.5 to +1.6) | -0.004 (-0.026 to +0.016) | +1.4 (-11.1 to +13.9) |
| mempalace:full minus babbulk:default | +0.0 (-1.6 to +1.7) | -0.2 (-3.1 to +2.6) | -0.001 (-0.021 to +0.018) | -4.2 (-16.7 to +8.3) |
| mms:full minus babbulk:default | -0.8 (-2.7 to +1.1) | -3.8 (-6.8 to -0.6) | -0.027 (-0.051 to -0.006) | -31.9 (-45.8 to -18.1) |

### Paired difference to bab:default, big10k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| babbulk:default minus bab:default | -0.2 (-0.6 to +0.0) | -0.5 (-1.4 to +0.3) | -0.005 (-0.009 to -0.000) | +5.6 (-1.4 to +12.5) |
| babbulk:text_only minus bab:default | -6.1 (-7.7 to -4.7) | -10.5 (-12.6 to -8.3) | -0.089 (-0.106 to -0.074) | +6.9 (-2.8 to +18.1) |
| mem0:full minus bab:default | +0.0 (-1.8 to +1.7) | -3.5 (-6.6 to -0.2) | -0.022 (-0.043 to -0.000) | +6.9 (-6.9 to +19.4) |
| mempalace:full minus bab:default | -1.9 (-4.1 to +0.1) | -2.8 (-5.6 to -0.1) | -0.027 (-0.047 to -0.008) | +1.4 (-11.1 to +13.9) |
| mms:full minus bab:default | -2.6 (-4.8 to -0.5) | -7.0 (-10.2 to -3.9) | -0.059 (-0.083 to -0.036) | -26.4 (-38.9 to -13.9) |

### Paired difference to babbulk:default, big10k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| bab:default minus babbulk:default | +0.2 (+0.0 to +0.6) | +0.5 (-0.3 to +1.2) | +0.005 (+0.000 to +0.009) | -5.6 (-12.5 to +1.4) |
| babbulk:text_only minus babbulk:default | -5.9 (-7.5 to -4.5) | -10.0 (-12.2 to -7.7) | -0.085 (-0.101 to -0.069) | +1.4 (-5.6 to +9.7) |
| mem0:full minus babbulk:default | +0.2 (-1.6 to +1.8) | -3.1 (-6.1 to +0.2) | -0.017 (-0.039 to +0.004) | +1.4 (-12.5 to +15.3) |
| mempalace:full minus babbulk:default | -1.7 (-3.9 to +0.3) | -2.4 (-5.1 to +0.6) | -0.022 (-0.042 to -0.003) | -4.2 (-16.7 to +8.3) |
| mms:full minus babbulk:default | -2.4 (-4.7 to -0.2) | -6.6 (-9.9 to -3.3) | -0.054 (-0.080 to -0.031) | -31.9 (-45.8 to -19.4) |

### Paired difference to bab:default, big50k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| babbulk:default minus bab:default | -0.7 (-1.5 to -0.1) | -0.9 (-1.7 to -0.2) | -0.010 (-0.015 to -0.006) | +5.6 (-1.4 to +12.5) |
| babbulk:text_only minus bab:default | -9.7 (-11.6 to -8.0) | -12.7 (-15.1 to -10.6) | -0.117 (-0.136 to -0.100) | +2.8 (-8.3 to +13.9) |
| mem0:full minus bab:default | -3.1 (-5.2 to -1.1) | -8.2 (-11.7 to -4.7) | -0.066 (-0.090 to -0.042) | +2.8 (-11.1 to +15.3) |
| mempalacebulk:full minus bab:default | -6.7 (-9.2 to -4.3) | -6.6 (-9.9 to -3.4) | -0.068 (-0.094 to -0.044) | -5.6 (-18.1 to +6.9) |
| mms:full minus bab:default | -10.7 (-13.8 to -8.1) | -12.8 (-16.2 to -9.3) | -0.124 (-0.152 to -0.098) | -27.8 (-40.3 to -15.3) |

### Paired difference to babbulk:default, big50k, points, 95% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead.

| comparison | hit@5 | hit@1 | MRR | update pass |
|---|---|---|---|---|
| bab:default minus babbulk:default | +0.7 (+0.1 to +1.5) | +0.9 (+0.2 to +1.7) | +0.010 (+0.006 to +0.015) | -5.6 (-12.5 to +1.4) |
| babbulk:text_only minus babbulk:default | -9.0 (-10.9 to -7.3) | -11.8 (-14.1 to -9.7) | -0.107 (-0.125 to -0.089) | -2.8 (-11.1 to +5.6) |
| mem0:full minus babbulk:default | -2.4 (-4.4 to -0.3) | -7.3 (-10.8 to -3.6) | -0.056 (-0.080 to -0.031) | -2.8 (-16.7 to +9.7) |
| mempalacebulk:full minus babbulk:default | -6.0 (-8.6 to -3.5) | -5.7 (-9.0 to -2.5) | -0.058 (-0.084 to -0.034) | -11.1 (-25.0 to +1.4) |
| mms:full minus babbulk:default | -10.0 (-12.8 to -7.3) | -11.9 (-15.7 to -8.4) | -0.114 (-0.143 to -0.087) | -33.3 (-47.2 to -20.8) |

### Write latency by position in the load (median / p95 ms for the writes number a to b): how the cost of a write grows with the store

| store | system:config | 0-500 | 500-1000 | 1000-2500 | 2500-5000 | 5000-10000 | 10000-25000 | 25000-50000 |
|---|---|---|---|---|---|---|---|---|
| big2k | bab:default | 30 / 53 | 31 / 53 | 37 / 64 | - | - | - | - |
| big2k | babbulk:default | 0 / 0 | 0 / 0 | 0 / 0 | - | - | - | - |
| big2k | babbulk:text_only | 0 / 0 | 0 / 0 | 0 / 0 | - | - | - | - |
| big2k | mem0:full | 411 / 1237 | 390 / 1064 | 364 / 918 | - | - | - | - |
| big2k | mempalace:full | 400 / 920 | 442 / 965 | 397 / 799 | - | - | - | - |
| big2k | mms:full | 576 / 982 | 605 / 1022 | 722 / 1076 | - | - | - | - |
| big5k | bab:default | 31 / 53 | 34 / 57 | 34 / 59 | 42 / 70 | - | - | - |
| big5k | babbulk:default | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | - | - | - |
| big5k | babbulk:text_only | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | - | - | - |
| big5k | mem0:full | 308 / 789 | 292 / 707 | 281 / 701 | 234 / 616 | - | - | - |
| big5k | mempalace:full | 381 / 616 | 395 / 622 | 321 / 688 | 334 / 666 | - | - | - |
| big5k | mms:full | 304 / 595 | 499 / 701 | 691 / 1092 | 690 / 865 | - | - | - |
| big10k | bab:default | 27 / 46 | 31 / 53 | 36 / 61 | 44 / 73 | 53 / 88 | - | - |
| big10k | babbulk:default | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | - | - |
| big10k | babbulk:text_only | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | - | - |
| big10k | mem0:full | 82 / 217 | 86 / 209 | 117 / 431 | 215 / 581 | 232 / 702 | - | - |
| big10k | mempalace:full | 119 / 233 | 138 / 272 | 303 / 717 | 222 / 470 | 295 / 598 | - | - |
| big10k | mms:full | 83 / 132 | 112 / 170 | 272 / 794 | 601 / 1018 | 611 / 930 | - | - |
| big50k | bab:default | 30 / 55 | 34 / 58 | 40 / 67 | 48 / 80 | 53 / 89 | 75 / 136 | 138 / 252 |
| big50k | babbulk:default | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| big50k | babbulk:text_only | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| big50k | mem0:full | 87 / 112 | 88 / 171 | 86 / 118 | 89 / 186 | 86 / 180 | 86 / 184 | 90 / 197 |
| big50k | mempalacebulk:full | 36 / 36 | 36 / 36 | 36 / 36 | 36 / 36 | 36 / 36 | 36 / 36 | 36 / 36 |
| big50k | mms:full | 101 / 196 | 197 / 295 | 301 / 394 | 318 / 402 | 404 / 508 | 603 / 804 | 1008 / 1306 |

### Refused writes (duplicate guard) split into target memories (they cannot be found) and distractors; other write errors; BAB 429 retries; rival hits not mapped to an id (chunks of distractors)

| store | system:config | refused | of them targets | of them distractors | other write errors | 429 retries | unmapped hits |
|---|---|---|---|---|---|---|---|
| big2k | bab:default | 103 | 14 | 89 | 0 | 0 | n/a |
| big2k | babbulk:default | 0 | 0 | 0 | 0 | n/a | n/a |
| big2k | babbulk:text_only | 0 | 0 | 0 | 0 | n/a | n/a |
| big2k | mem0:full | 0 | 0 | 0 | 0 | n/a | 0 |
| big2k | mempalace:full | 0 | 0 | 0 | 0 | n/a | 817 |
| big2k | mms:full | 62 | 54 | 8 | 0 | n/a | 0 |
| big5k | bab:default | 393 | 14 | 379 | 0 | 0 | n/a |
| big5k | babbulk:default | 0 | 0 | 0 | 0 | n/a | n/a |
| big5k | babbulk:text_only | 0 | 0 | 0 | 0 | n/a | n/a |
| big5k | mem0:full | 0 | 0 | 0 | 0 | n/a | 0 |
| big5k | mempalace:full | 0 | 0 | 0 | 0 | n/a | 1155 |
| big5k | mms:full | 148 | 55 | 93 | 0 | n/a | 0 |
| big10k | bab:default | 1050 | 14 | 1036 | 0 | 0 | n/a |
| big10k | babbulk:default | 0 | 0 | 0 | 0 | n/a | n/a |
| big10k | babbulk:text_only | 0 | 0 | 0 | 0 | n/a | n/a |
| big10k | mem0:full | 0 | 0 | 0 | 0 | n/a | 0 |
| big10k | mempalace:full | 0 | 0 | 0 | 0 | n/a | 1401 |
| big10k | mms:full | 400 | 55 | 345 | 0 | n/a | 0 |
| big50k | bab:default | 8438 | 14 | 8424 | 1 | 0 | n/a |
| big50k | babbulk:default | 0 | 0 | 0 | 0 | n/a | n/a |
| big50k | babbulk:text_only | 0 | 0 | 0 | 0 | n/a | n/a |
| big50k | mem0:full | 0 | 0 | 0 | 0 | n/a | 0 |
| big50k | mempalacebulk:full | 0 | 0 | 0 | 0 | n/a | 1715 |
| big50k | mms:full | 5758 | 55 | 5703 | 0 | n/a | 0 |

### Questions where a distractor ranks first, and how many of those distractors hold at least 80% of the answer's key terms (a crude screen, not proof the answer is there)

| store | system:config | distractor ranked 1st | holds >=80% of answer terms | share | holds >=60% | share |
|---|---|---|---|---|---|---|
| big2k | bab:default | 25 | 0 | 0.0% | 0 | 0.0% |
| big2k | babbulk:default | 26 | 0 | 0.0% | 0 | 0.0% |
| big2k | babbulk:text_only | 41 | 0 | 0.0% | 0 | 0.0% |
| big2k | mem0:full | 36 | 0 | 0.0% | 0 | 0.0% |
| big2k | mempalace:full | 22 | 0 | 0.0% | 0 | 0.0% |
| big2k | mms:full | 56 | 0 | 0.0% | 0 | 0.0% |
| big5k | bab:default | 55 | 0 | 0.0% | 3 | 5.5% |
| big5k | babbulk:default | 60 | 0 | 0.0% | 3 | 5.0% |
| big5k | babbulk:text_only | 96 | 0 | 0.0% | 3 | 3.1% |
| big5k | mem0:full | 94 | 0 | 0.0% | 3 | 3.2% |
| big5k | mempalace:full | 53 | 0 | 0.0% | 2 | 3.8% |
| big5k | mms:full | 116 | 0 | 0.0% | 3 | 2.6% |
| big10k | bab:default | 86 | 0 | 0.0% | 3 | 3.5% |
| big10k | babbulk:default | 92 | 0 | 0.0% | 3 | 3.3% |
| big10k | babbulk:text_only | 149 | 0 | 0.0% | 3 | 2.0% |
| big10k | mem0:full | 150 | 0 | 0.0% | 3 | 2.0% |
| big10k | mempalace:full | 77 | 0 | 0.0% | 2 | 2.6% |
| big10k | mms:full | 187 | 0 | 0.0% | 3 | 1.6% |
| big50k | bab:default | 175 | 1 | 0.6% | 7 | 4.0% |
| big50k | babbulk:default | 185 | 1 | 0.5% | 7 | 3.8% |
| big50k | babbulk:text_only | 280 | 1 | 0.4% | 8 | 2.9% |
| big50k | mem0:full | 283 | 3 | 1.1% | 19 | 6.7% |
| big50k | mempalacebulk:full | 146 | 0 | 0.0% | 7 | 4.8% |
| big50k | mms:full | 333 | 2 | 0.6% | 16 | 4.8% |

Sample of cases with at least 60% coverage (for manual reading): store | system | question id | term coverage | question | distractor title

- big10k | babbulk:default | grafana__k6/q093 | 0.75 | What exit code do cloud runs return when aborted for reasons other than thresholds? | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big10k | babbulk:default | grafana__k6/q094 | 0.78 | My CI treats exit code 0 as success for cloud test runs, but a run was aborted by a timeout. How does this beh | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big10k | babbulk:default | rust-lang__rfcs/q083 | 0.6 | What must working groups include in terms of compiler team members? | Tier 2 with host tools
- big10k | mem0:full | cncf__foundation/q003 | 0.71 | Who can vote in a CNCF maintainer-chosen seat election? | Maintainers Election Policy
- big10k | mem0:full | grafana__k6/q093 | 0.75 | What exit code do cloud runs return when aborted for reasons other than thresholds? | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big10k | mem0:full | grafana__k6/q094 | 0.78 | My CI treats exit code 0 as success for cloud test runs, but a run was aborted by a timeout. How does this beh | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big50k | babbulk:default | denoland__deno/q048 | 0.71 | How do I run the version bump step of a release? | Phase 1: Bumping versions
- big50k | babbulk:default | grafana__k6/q093 | 0.75 | What exit code do cloud runs return when aborted for reasons other than thresholds? | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big50k | babbulk:default | grafana__k6/q094 | 0.78 | My CI treats exit code 0 as success for cloud test runs, but a run was aborted by a timeout. How does this beh | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big50k | babbulk:default | grafana__k6/q095 | 0.69 | What is the priority order of feature flag configuration sources and are they merged? | Requirement: Configuration surfaces with winner-takes-all precedence
- big50k | babbulk:default | rust-lang__rfcs/q083 | 0.6 | What must working groups include in terms of compiler team members? | Tier 2 with host tools
- big50k | babbulk:default | sourcegraph__handbook/q045 | 0.83 | I pay for home internet and my phone. Do I need to submit receipts for these? | Internet, phone, and wellness benefits
- big50k | babbulk:default | vitejs__vite/q046 | 0.6 | How does Vite load the config file and how can I use native loading? | Debugging the Config File in VS Code
- big50k | mem0:full | astral-sh__ruff/q017 | 0.73 | When proposing a new lint rule, how do I decide which category it belongs to if it is too noisy or opinionated | Trying out categories
- big50k | mem0:full | astral-sh__ruff/q021 | 0.75 | How do I compare benchmark results against a saved baseline? | Benchmark-driven Development
- big50k | mem0:full | astral-sh__ruff/q088 | 0.64 | I select ALL rules and ignore a whole category, but also select one specific rule from it. Which setting wins  | Rule selector precedence
- big50k | mem0:full | cncf__foundation/q003 | 0.71 | Who can vote in a CNCF maintainer-chosen seat election? | Maintainers Election Policy
- big50k | mem0:full | denoland__deno/q048 | 0.71 | How do I run the version bump step of a release? | Phase 1: Bumping versions
- big50k | mem0:full | dotnet__aspnetcore/q085 | 0.67 | I want to know when tests marked quarantined run against pull requests and the main branch. Is there a pipelin | Data flow
- big50k | mem0:full | grafana__k6/q003 | 0.64 | Can feature flags be set from inside a script's options block? | Requirement: Script options block is unsupported
- big50k | mem0:full | grafana__k6/q004 | 0.64 | I put a features key in the options object of my test script to turn on an experimental flag, but nothing seem | Requirement: Script options block is unsupported
- big50k | mem0:full | grafana__k6/q060 | 0.62 | In the new HTTP API design I want separate configurations for two different services in one script. How would  | Phase 4: expand, polish and stabilize the API
- big50k | mem0:full | grafana__k6/q093 | 0.75 | What exit code do cloud runs return when aborted for reasons other than thresholds? | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big50k | mem0:full | grafana__k6/q094 | 0.78 | My CI treats exit code 0 as success for cloud test runs, but a run was aborted by a timeout. How does this beh | Cloud run non-threshold aborts now exit with code 97 [#5769](https://github.com/grafana/k6
- big50k | mem0:full | sourcegraph__handbook/q002 | 0.8 | What birthday gift does the People team send teammates? | Birthday gift budget
- big50k | mem0:full | sourcegraph__handbook/q003 | 0.8 | It's my teammate's birthday soon and I want to know if the company sends something. What is the standard pract | Work anniversary and birthday gifting
- big50k | mem0:full | sourcegraph__handbook/q012 | 0.75 | What share of health insurance premiums does the company cover for US employees? | **2024 Benefit plans**
- big50k | mem0:full | sourcegraph__handbook/q019 | 0.67 | I want to understand how my pay band was calculated compared with the market for my location. | **Base pay:**
- big50k | mem0:full | sourcegraph__handbook/q076 | 1.0 | My meetings keep running over and people complain. What is the company expectation? | Internal meetings
- big50k | mem0:full | vitejs__vite/q013 | 0.6 | What does server.strictPort do and what is the default dev server port? | preview.strictPort
- big50k | mem0:full | vitejs__vite/q014 | 0.67 | My dev server started on a different port than I configured because the port was busy. How can I make it fail  | preview.strictPort
- big50k | mem0:full | vitejs__vite/q071 | 0.67 | How can I make a plugin apply only during build or only during serve? | Conditional Application
