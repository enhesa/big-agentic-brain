FROM python:3.11-slim
ENV HOME=/home/bench PYTHONUNBUFFERED=1
RUN mkdir -p /home/bench /app && pip install --no-cache-dir -q mcp-memory-service[sqlite]==12.4.0 && pip freeze > /app/freeze.txt
COPY big_rival_lib.py warm.py /app/
RUN python /app/warm.py mms && rm -rf /tmp/w
