FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip \
 && pip install --no-cache-dir -r requirements.txt
COPY server ./server
COPY tools ./tools
COPY web ./web
# The built-in icon is drawn here, so the project holds no picture files.
RUN python -m server.make_icons web/icons \
 && chmod -R a+rX /app \
 && useradd --uid 10001 --create-home app \
 && mkdir /data && chown app:app /data
USER app
VOLUME /data
EXPOSE 8080
CMD ["uvicorn", "server.main:app", "--host", "0.0.0.0", "--port", "8080", "--proxy-headers", "--forwarded-allow-ips", "*"]
