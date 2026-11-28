# Only used if a host builds this repo as a Docker service. On Render, deploy
# with the Blueprint (render.yaml), which runs it as a Python web service.
FROM python:3.12-slim

WORKDIR /code

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy the whole project so `app/`, `manage.py` and the templates sit side by side.
COPY . .

ENV ENV=production
# Create the tables (and demo data on first run), then serve on the host's port.
CMD ["sh", "-c", "python manage.py init --no-drop && python manage.py run --host 0.0.0.0 --port ${PORT:-10000}"]
