FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates fonts-dejavu-core libgomp1 \
  && rm -rf /var/lib/apt/lists/* \
  && python3 -m venv /opt/pdf \
  && /opt/pdf/bin/pip install --no-cache-dir --only-binary=:all: PyMuPDF==1.26.7 Pillow==12.2.0
ENV PATH="/opt/pdf/bin:${PATH}" PYTHONDONTWRITEBYTECODE=1
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
RUN npm run build && mkdir -p /app/.data && chown node:node /app/.data
ENV NODE_ENV=production PORT=3000
USER node
VOLUME ["/app/.data"]
EXPOSE 3000
CMD ["node","--expose-gc","--max-semi-space-size=8","--max-old-space-size=320","--import","tsx","production.ts"]
