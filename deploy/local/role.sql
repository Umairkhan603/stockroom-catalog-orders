\getenv writer_password WRITER_PASSWORD
CREATE ROLE order_writer LOGIN PASSWORD :'writer_password';
