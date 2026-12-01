# Shared by premium-service and claims-analytics.  Build context = repo root.
#   docker build -f docker/python.Dockerfile --build-arg APP=premium-service  --build-arg PORT=8711 -t insurecore-premium .
#   docker build -f docker/python.Dockerfile --build-arg APP=claims-analytics --build-arg PORT=8712 -t insurecore-analytics .
FROM python:3.12-slim
ARG APP=premium-service
ARG PORT=8711
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=${PORT}
WORKDIR /srv
RUN useradd -r -u 10001 app
COPY apps/${APP}/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY apps/${APP}/ .
USER app
EXPOSE ${PORT}
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 CMD python -c "import urllib.request,os;urllib.request.urlopen('http://127.0.0.1:'+os.environ['PORT']+'/health')" || exit 1
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --no-server-header"]
