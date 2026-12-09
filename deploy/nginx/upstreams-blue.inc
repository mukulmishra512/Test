upstream backend_active {
    server 127.0.0.1:5001 max_fails=3 fail_timeout=10s;
    keepalive 32;
}

upstream frontend_active {
    server 127.0.0.1:3001 max_fails=3 fail_timeout=10s;
    keepalive 32;
}
